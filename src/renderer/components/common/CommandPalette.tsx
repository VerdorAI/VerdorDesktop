/**
 * `[Renderer]` 全局 `Mod+K` 命令面板组件（会话跳转、设置直达、主题切换与 L3 系统诊断入口，对应 `design/0007`、`spec/0007`、`spec/0008`）。
 */

import * as React from 'react';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { Check, MessageSquare, Pin, Plus, Search } from 'lucide-react';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import { ModalLayerContext, ModalOcclusionTracker } from '@/components/ui/modal-layer-context';
import { resolveDeviceDisplayName } from '@/features/sidebar/deviceDisplayHelpers';
import { useTerminalTasks } from '@/features/terminal/useTerminalTasks';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  DEFAULT_OPEN_TASK_MANAGER_COMBO,
  formatKeybindingHint,
  OPEN_TASK_MANAGER_SHORTCUT_ID,
} from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import {
  resolvePreferredTargetNodeId,
  useConnectionStore,
} from '@/stores/connection.store';
import { defaultFilter } from 'cmdk';
import { useArchiveStore } from '@/stores/archive.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import {
  buildCommandPaletteActionGroups,
  extractNodeIdFromPath,
  resolveCommandSessionMeta,
  sortCommandPaletteSessions,
  type CommandActionItem,
} from './commandPaletteItems';

// ==============================
// 导出 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link CommandPalette} 全局命令面板属性。
 */
export interface CommandPaletteProps {
  /** 覆盖外层浮动命令面板对话容器（`DialogPrimitive.Popup`）的样式类名。 */
  className?: string;
}

// ==============================
// 导出全局命令面板组件
// ==============================

/**
 * `[Renderer]` 幽篁桌面端全局命令面板（`⌘K` / `Ctrl+K`，层叠级别 `Z-40`）。
 *
 * @remarks
 * 本组件运行于渲染进程（`renderer`）并强依赖以下全局上下文：
 * - 路由上下文：使用 `@tanstack/react-router` 的 `useNavigate` 与 `useLocation` 进行跳转和路径节点解析；
 * - 状态 Store：订阅 `useUiStore`、`useSessionStore` 与 `useConnectionStore` 读写面板开关、主题、动效、会话与节点。
 *
 * 交互与可访问性约定：
 * - 基于 `@base-ui/react/dialog` 与 `m.div`（`createOverlayMotionPreset`）构建顶部偏置悬浮弹窗
 *   （`top-[16vh]`、`max-w-[560px]`、`z-[var(--z-modal)]`），内建焦点陷阱与 `sr-only` 无障碍标题描述；
 * - 打开渲染期间自动挂载 {@link ModalOcclusionTracker} 与 {@link ModalLayerContext}，保证原生
 *   `WebContentsView` 正确冻结且内部浮层抬升至模态之上；
 * - 在 `onOpenChange` 拦截 `escape-key` 事件并阻止默认行为与继续冒泡，仅关闭命令面板自身，
 *   防止事件继续传播至外层 `WorkbenchShell` 的全局 Escape 栈导致误关第二层抽屉/Sheet；
 * - 共提供四组内置指令：最近对话与项目（最多前 40 条，置顶优先）、右侧面板动作、工作台与视图动作、节点与连接；
 * - 静态条目构造与会话排序元数据解析拆分于同目录内部辅助模块。
 *
 * @example
 * ```tsx
 * // 通常挂载于 WorkbenchShell 根布局内，开关由 useUiStore().commandPaletteOpen 统一调度
 * <CommandPalette />
 * ```
 */
export const CommandPalette: React.FC<CommandPaletteProps> = ({ className }) => {
  const { t } = useAppTranslation('nav');
  const { t: tCommon } = useAppTranslation('common');
  const navigate = useNavigate();
  const location = useLocation();

  const open = useUiStore((s) => s.commandPaletteOpen);
  const setOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setDiagnosticsModalOpen = useUiStore((s) => s.setDiagnosticsModalOpen);
  const setExportLogsModalOpen = useUiStore((s) => s.setExportLogsModalOpen);
  const openSettingsModal = useUiStore((s) => s.openSettingsModal);
  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const setTheme = useUiStore((s) => s.setTheme);
  const motionMode = useUiStore((s) => s.motionMode);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const setMotionMode = useUiStore((s) => s.setMotionMode);
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const rightOpen = useUiStore((s) => s.rightOpen);
  const setRightOpen = useUiStore((s) => s.setRightOpen);
  const toggleRight = useUiStore((s) => s.toggleRight);
  const rightSplit = useUiStore((s) => s.rightSplit);
  const toggleRightSplit = useUiStore((s) => s.toggleRightSplit);
  const boardPlacement = useUiStore((s) => s.boardPlacement);
  const setBoardPlacement = useUiStore((s) => s.setBoardPlacement);
  const openModuleInPane = useUiStore((s) => s.openModuleInPane);
  const pinnedSessionIds = useUiStore((s) => s.pinnedSessionIds);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const pushToast = useUiStore((s) => s.pushToast);

  const archive = useArchiveStore();
  const sessions = useSessionStore((s) => s.sessions);
  const sessionsByNode = useSessionStore((s) => s.sessionsByNode);
  const nodeIdBySessionId = useSessionStore((s) => s.nodeIdBySessionId);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const activeSessionKey = useSessionStore((s) => s.activeSessionKey);
  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);
  const selectSession = useSessionStore((s) => s.selectSession);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const openPluginWindows = usePluginStore((s) => s.openPluginWindows);
  const pluginOverlaysHidden = usePluginStore((s) => s.pluginOverlaysHidden);
  const hasOverlayCapablePlugin = usePluginStore((s) =>
    s.plugins.some(
      (p) => p.enabled && p.trusted && Boolean(p.windows?.some((w) => w.preset === 'overlay')),
    ),
  );
  const nodes = useConnectionStore((s) => s.nodes);
  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const setViewScope = useConnectionStore((s) => s.setViewScope);
  const connectDevice = useConnectionStore((s) => s.connectDevice);
  const localDeviceId = useConnectionStore((s) => s.localDeviceId);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const connection = useConnectionStore((s) => s.connection);
  const connected = connection.status === 'connected';
  const daemonCapabilities = connection.handshake?.capabilities;
  const { workspaceRoot } = useTerminalTasks();
  const createWorkspaceShell = React.useCallback(() => {
    void useTerminalStore.getState().createUserTerminal({ workspaceRoot, cols: 80, rows: 24 })
      .catch((error: unknown) =>
        pushToast(
          error instanceof Error ? error.message : t('commandPalette.toasts.createTerminalFailed'),
          'error',
        ),
      );
  }, [pushToast, t, workspaceRoot]);
  const canCreateWorkspaceShell = connected && Boolean(workspaceRoot) && getPlatformCapabilities().canAttachPty;

  const [search, setSearch] = React.useState('');

  React.useEffect(() => {
    if (open) {
      setSearch('');
    }
  }, [open]);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean, eventDetails: DialogPrimitive.Root.ChangeEventDetails) => {
      if (!nextOpen && eventDetails.reason === 'escape-key') {
        // 在命令面板内部直接拦截并消费 Escape，防止外层全局 Escape 栈同时关闭其它浮层。
        eventDetails.event.preventDefault();
        eventDetails.event.stopPropagation();
      }
      setOpen(nextOpen);
    },
    [setOpen],
  );

  const effectiveNodeId = activeNodeId ?? extractNodeIdFromPath(location.pathname);
  const preferredTargetNodeId = React.useMemo(
    () =>
      resolvePreferredTargetNodeId({
        devices,
        devicesById,
        viewScope,
        localDeviceId,
        focusedNodeId,
        activeNodeId,
        connection,
        nodes,
      }) ?? (effectiveNodeId && effectiveNodeId !== 'all' ? effectiveNodeId : null),
    [
      activeNodeId,
      connection,
      devices,
      devicesById,
      effectiveNodeId,
      focusedNodeId,
      localDeviceId,
      nodes,
      viewScope,
    ],
  );
  const isSessionRoute = location.pathname.includes('/sessions/');
  const localFallbackLabel = tCommon('deviceScope.linkLocal');

  const aggregatedSessions = React.useMemo(() => {
    const bucketEntries = Object.entries(sessionsByNode);
    if (bucketEntries.length > 0) {
      const seen = new Set<string>();
      const collected: Array<(typeof sessions)[number] & { readonly nodeId: string }> = [];
      for (const [nodeId, list] of bucketEntries) {
        for (const session of list) {
          if (Number(session.archivedUnixMs)) continue;
          const dedupeKey = `${nodeId}::${session.sessionId}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          collected.push({ ...session, nodeId });
        }
      }
      return collected;
    }
    return sessions
      .filter((s) => !Number(s.archivedUnixMs))
      .map((session) => ({
        ...session,
        nodeId:
          nodeIdBySessionId[session.sessionId] ??
          (effectiveNodeId && effectiveNodeId !== 'all' ? effectiveNodeId : ''),
      }));
  }, [effectiveNodeId, nodeIdBySessionId, sessions, sessionsByNode]);

  const aggregatedArchivedSessions = React.useMemo(() => {
    const byNodeEntries = Object.entries(archive.byNode ?? {});
    if (byNodeEntries.length > 0) {
      const seen = new Set<string>();
      const collected: Array<(typeof archive.items)[number] & { readonly nodeId: string }> = [];
      for (const [nodeId, bucket] of byNodeEntries) {
        if (!bucket?.supported) continue;
        for (const item of bucket.items ?? []) {
          const dedupeKey = `${nodeId}::${item.sessionId}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          collected.push({ ...item, nodeId });
        }
      }
      return collected;
    }
    const fallbackNodeId =
      archive.activeNodeId ||
      (effectiveNodeId && effectiveNodeId !== 'all' ? effectiveNodeId : '');
    return archive.items.map((item) => ({
      ...item,
      nodeId: nodeIdBySessionId[item.sessionId] ?? fallbackNodeId,
    }));
  }, [archive.activeNodeId, archive.byNode, archive.items, effectiveNodeId, nodeIdBySessionId]);

  const anyArchiveSupported = React.useMemo(() => {
    if (archive.supported) return true;
    return Object.values(archive.byNode ?? {}).some((bucket) => bucket?.supported);
  }, [archive.byNode, archive.supported]);

  const showCrossDeviceSessionBadge = React.useMemo(() => {
    if (devices.length > 1) return true;
    const distinctNodes = new Set(
      aggregatedSessions.map((entry) => entry.nodeId).filter(Boolean),
    );
    return distinctNodes.size > 1;
  }, [aggregatedSessions, devices.length]);

  const guardedOpenModuleInPane = React.useCallback(
    (paneIndex: 0 | 1, moduleId: Parameters<typeof openModuleInPane>[1]) => {
      if (!isSessionRoute) {
        pushToast(t('commandPalette.toasts.needSessionForRightSide'));
        return;
      }
      openModuleInPane(paneIndex, moduleId);
    },
    [isSessionRoute, openModuleInPane, pushToast, t],
  );

  const guardedSetRightOpen = React.useCallback(
    (nextOpen: boolean) => {
      if (nextOpen && !isSessionRoute) {
        pushToast(t('commandPalette.toasts.needSessionForRightSide'));
        return;
      }
      setRightOpen(nextOpen);
    },
    [isSessionRoute, pushToast, setRightOpen, t],
  );

  const guardedToggleRight = React.useCallback(() => {
    if (!isSessionRoute) {
      pushToast(t('commandPalette.toasts.needSessionForRightSide'));
      return;
    }
    toggleRight();
  }, [isSessionRoute, pushToast, t, toggleRight]);

  const guardedToggleRightSplit = React.useCallback(() => {
    if (!isSessionRoute) {
      pushToast(t('commandPalette.toasts.needSessionForRightSide'));
      return;
    }
    toggleRightSplit();
  }, [isSessionRoute, pushToast, t, toggleRightSplit]);

  const sortedSessions = React.useMemo(
    () =>
      sortCommandPaletteSessions(
        aggregatedSessions,
        pinnedSessionIds,
        search.trim() ? aggregatedSessions.length : 40,
      ),
    [aggregatedSessions, pinnedSessionIds, search],
  );

  const runAndClose = React.useCallback(
    (action: () => void) => {
      setOpen(false);
      action();
    },
    [setOpen],
  );

  const handleSelectViewScope = React.useCallback(
    (nextScope: 'all' | string) => {
      setViewScope(nextScope);
      if (nextScope !== 'all') {
        const targetDevice = devicesById[nextScope];
        if (
          targetDevice &&
          targetDevice.status !== 'connected' &&
          targetDevice.status !== 'connecting'
        ) {
          void connectDevice(nextScope);
        }
      }
      const aggRouteMatch = /^\/nodes\/[^/]+\/(projects|artifacts|automations|usage)(?:\/|$)/.exec(
        location.pathname,
      );
      if (aggRouteMatch) {
        const section = aggRouteMatch[1] as 'projects' | 'artifacts' | 'automations' | 'usage';
        void navigate({
          to: `/nodes/$nodeId/${section}` as never,
          params: { nodeId: nextScope } as never,
        });
      }
    },
    [connectDevice, devicesById, location.pathname, navigate, setViewScope],
  );

  const handleNewSession = React.useCallback(() => {
    runAndClose(() => {
      openNewSessionDraft();
      const targetNode = preferredTargetNodeId ?? effectiveNodeId;
      React.startTransition(() => {
        if (targetNode) {
          void navigate({ to: '/nodes/$nodeId', params: { nodeId: targetNode } });
        } else {
          void navigate({ to: '/connect' });
        }
      });
    });
  }, [effectiveNodeId, navigate, openNewSessionDraft, preferredTargetNodeId, runAndClose]);

  const handleSelectSession = React.useCallback(
    (sessionId: string, sessionNodeId?: string) => {
      runAndClose(() => {
        const targetNodeId =
          (sessionNodeId && sessionNodeId.trim()) ||
          nodeIdBySessionId[sessionId] ||
          preferredTargetNodeId ||
          effectiveNodeId;
        React.startTransition(() => {
          const sessionStore = useSessionStore.getState();
          if (sessionStore.activeSessionId === sessionId && sessionStore.activeSubagentId) {
            sessionStore.focusExternalSubagent(null);
          }
          if (targetNodeId) {
            void navigate({
              to: '/nodes/$nodeId/sessions/$sessionId',
              params: { nodeId: targetNodeId, sessionId },
            });
          } else {
            void selectSession(sessionId);
          }
        });
      });
    },
    [effectiveNodeId, navigate, nodeIdBySessionId, preferredTargetNodeId, runAndClose, selectSession],
  );

  const customKeybindings = useUiStore((s) => s.customKeybindings);

  const shortcutNewChat = React.useMemo(
    () => formatKeybindingHint(customKeybindings['new-session'] || 'mod+n'),
    [customKeybindings],
  );
  const shortcutSidebar = React.useMemo(
    () => formatKeybindingHint(customKeybindings['toggle-sidebar'] || 'mod+\\'),
    [customKeybindings],
  );
  const shortcutRight = React.useMemo(
    () => formatKeybindingHint(customKeybindings['toggle-right-panel'] || 'mod+.'),
    [customKeybindings],
  );
  const shortcutTaskManager = React.useMemo(
    () =>
      formatKeybindingHint(
        customKeybindings[OPEN_TASK_MANAGER_SHORTCUT_ID] || DEFAULT_OPEN_TASK_MANAGER_COMBO,
      ),
    [customKeybindings],
  );

  const openTaskManager = React.useCallback(() => {
    void getVerdorClient()
      .openTaskManager?.(preferredTargetNodeId ?? effectiveNodeId ?? undefined)
      .catch(() => {});
  }, [effectiveNodeId, preferredTargetNodeId]);

  const openDiagnosticsModal = React.useCallback(() => {
    setDiagnosticsModalOpen(true);
  }, [setDiagnosticsModalOpen]);

  const openExportLogsModal = React.useCallback(() => {
    setExportLogsModalOpen(true);
  }, [setExportLogsModalOpen]);

  const handleToggleAllPluginOverlays = React.useCallback(() => {
    void usePluginStore
      .getState()
      .toggleAllPluginOverlays()
      .then((res) => {
        pushToast(
          res.overlaysHidden
            ? t('commandPalette.toasts.overlaysHidden')
            : t('commandPalette.toasts.overlaysRestored'),
        );
      })
      .catch(() => {});
  }, [pushToast, t]);

  const handleFocusPluginWindow = React.useCallback(
    (win: (typeof openPluginWindows)[number]) => {
      if (!win.pluginId) return;
      void usePluginStore
        .getState()
        .openPluginWindow({
          ...(win.nodeId ? { nodeId: win.nodeId } : {}),
          ...(win.daemonId ? { daemonId: win.daemonId } : {}),
          pluginId: win.pluginId,
          windowKey: win.windowKey,
          preset: win.preset,
          title: win.title,
          userInitiated: true,
        })
        .catch(() => {});
    },
    [],
  );

  const handleClosePluginWindow = React.useCallback(
    (win: (typeof openPluginWindows)[number]) => {
      void usePluginStore
        .getState()
        .closePluginWindow({
          ...(win.nodeId ? { nodeId: win.nodeId } : {}),
          ...(win.pluginId ? { pluginId: win.pluginId } : {}),
          windowKey: win.windowKey,
        })
        .catch(() => {});
    },
    [],
  );

  const handleCloseAllPluginWindows = React.useCallback(() => {
    void usePluginStore
      .getState()
      .closePluginWindow()
      .then(() => {
        pushToast(t('commandPalette.toasts.pluginWindowsClosed'));
      })
      .catch(() => {});
  }, [pushToast, t]);

  const { rightSideItems, pluginWindowItems, workbenchItems, nodeItems } = React.useMemo(
    () =>
      buildCommandPaletteActionGroups({
        effectiveNodeId,
        activeNodeId,
        nodes,
        devices,
        viewScope,
        onSelectViewScope: handleSelectViewScope,
        preferredTargetNodeId,
        tCommon,
        daemonCapabilities,
        resolvedTheme,
        sidebarOpen,
        rightOpen,
        rightSplit,
        boardPlacement,
        setBoardPlacement,
        createWorkspaceShell: canCreateWorkspaceShell ? createWorkspaceShell : undefined,
        motionMode,
        resolvedMotionMode,
        shortcutSidebar,
        shortcutRight,
        runAndClose,
        openModuleInPane: guardedOpenModuleInPane,
        setRightOpen: guardedSetRightOpen,
        toggleRightSplit: guardedToggleRightSplit,
        toggleRight: guardedToggleRight,
        setTheme,
        toggleSidebar,
        setMotionMode,
        pushToast,
        openDiagnosticsModal,
        openTaskManager,
        shortcutTaskManager,
        openExportLogsModal,
        openSettingsModal,
        t,
        openPluginWindows,
        pluginOverlaysHidden,
        hasOverlayCapablePlugin,
        onToggleAllPluginOverlays: handleToggleAllPluginOverlays,
        onFocusPluginWindow: handleFocusPluginWindow,
        onClosePluginWindow: handleClosePluginWindow,
        onCloseAllPluginWindows: handleCloseAllPluginWindows,
        navigateTo: ({ to, params, search }) => {
          void navigate({ to: to as never, params: params as never, search: search as never });
        },
      }),
    [
      effectiveNodeId,
      activeNodeId,
      nodes,
      devices,
      viewScope,
      handleSelectViewScope,
      preferredTargetNodeId,
      tCommon,
      daemonCapabilities,
      resolvedTheme,
      sidebarOpen,
      rightOpen,
      rightSplit,
      boardPlacement,
      setBoardPlacement,
      canCreateWorkspaceShell,
      createWorkspaceShell,
      motionMode,
      resolvedMotionMode,
      shortcutSidebar,
      shortcutRight,
      runAndClose,
      guardedOpenModuleInPane,
      guardedSetRightOpen,
      guardedToggleRightSplit,
      guardedToggleRight,
      setTheme,
      toggleSidebar,
      setMotionMode,
      pushToast,
      openDiagnosticsModal,
      openExportLogsModal,
      openSettingsModal,
      t,
      openPluginWindows,
      pluginOverlaysHidden,
      hasOverlayCapablePlugin,
      handleToggleAllPluginOverlays,
      handleFocusPluginWindow,
      handleClosePluginWindow,
      handleCloseAllPluginWindows,
      navigate,
    ],
  );

  return (
    <DialogPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <DialogPrimitive.Portal>
        <ModalOcclusionTracker />
        <DialogPrimitive.Backdrop
          data-slot="command-palette-overlay"
          className="verdor-modal-backdrop fixed inset-0 z-[var(--z-modal)] bg-black/25 dark:bg-black/45"
        />
        <DialogPrimitive.Viewport
          data-slot="command-palette-positioner"
          className="pointer-events-none fixed inset-0 z-[var(--z-modal)] flex items-start justify-center px-4 pt-[16vh]"
        >
          <DialogPrimitive.Popup
            data-slot="command-palette"
            aria-label={t('commandPalette.ariaLabel')}
            style={{ boxShadow: 'var(--shadow-float-panel)' }}
            className={cn(
              'verdor-modal-popup pointer-events-auto w-full max-w-[560px] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground select-none focus:outline-none',
              className,
            )}
          >
            <ModalLayerContext.Provider value={true}>
              <DialogPrimitive.Title className="sr-only">
                {t('commandPalette.title')}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">
                {t('commandPalette.description')}
              </DialogPrimitive.Description>

              <Command
                loop
                filter={(value, query, keywords) => {
                  const archived = value.startsWith('archive:');
                  const score = defaultFilter(archived ? value.slice(8) : value, query, keywords);
                  return !score ? 0 : archived ? score / 2 : (1 + score) / 2;
                }}
                className="rounded-[inherit] bg-popover [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group]]:px-1.5 [&_[cmdk-item]]:relative [&_[cmdk-item]]:pl-3 [&_[cmdk-item]]:pr-2.5 [&_[cmdk-item]]:py-2 [&_[cmdk-item]]:before:pointer-events-none [&_[cmdk-item]]:before:absolute [&_[cmdk-item]]:before:top-1.5 [&_[cmdk-item]]:before:bottom-1.5 [&_[cmdk-item]]:before:left-[2px] [&_[cmdk-item]]:before:w-[2.5px] [&_[cmdk-item]]:before:rounded-full [&_[cmdk-item]]:before:content-[''] [&_[cmdk-item][data-selected=true]]:before:bg-primary"
              >
                <div className="relative flex items-center">
                  <div className="w-full">
                    <CommandInput
                      value={search}
                      onValueChange={setSearch}
                      placeholder={t('commandPalette.searchPlaceholder')}
                      className="pr-12"
                    />
                  </div>
                  <kbd className="pointer-events-none absolute right-3 inline-flex h-5 items-center rounded border border-border bg-muted/80 px-1.5 font-mono text-[10.5px] text-muted-foreground">
                    Esc
                  </kbd>
                </div>

                <CommandList className="max-h-[min(380px,56vh)]">
                  <CommandEmpty>
                    <div className="flex flex-col items-center gap-1.5 py-2">
                      <Search className="size-4 text-muted-foreground/70" strokeWidth={1.75} />
                      <span>{t('commandPalette.empty')}</span>
                    </div>
                  </CommandEmpty>

                  {/* 第一组：最近对话与项目 */}
                  <CommandGroup heading={t('commandPalette.groups.recentSessions')}>
                    <CommandItem
                      value={t('commandPalette.keywords.newChat')}
                      onSelect={handleNewSession}
                    >
                      <Plus className="size-4 text-emphasis" strokeWidth={1.75} />
                      <span className="truncate font-medium">{t('commandPalette.newChat')}</span>
                      <CommandShortcut>{shortcutNewChat}</CommandShortcut>
                    </CommandItem>

                    {sortedSessions.map((session) => {
                      const entryNodeId = session.nodeId;
                      const ownerDevice = entryNodeId ? devicesById[entryNodeId] : undefined;
                      const deviceAlias = ownerDevice
                        ? resolveDeviceDisplayName(ownerDevice, localFallbackLabel)
                        : entryNodeId || undefined;
                      const deviceTone = ownerDevice
                        ? resolveDeviceColorTone(ownerDevice.colorToken)
                        : null;
                      const meta = resolveCommandSessionMeta(
                        session,
                        localSessionAliases,
                        pinnedSessionIds,
                        activeSessionId,
                        t,
                        {
                          nodeId: entryNodeId,
                          deviceAlias: showCrossDeviceSessionBadge ? deviceAlias : undefined,
                          activeSessionNodeId: activeSessionKey?.nodeId,
                        },
                      );
                      return (
                        <CommandItem
                          key={entryNodeId ? `${entryNodeId}::${meta.sessionId}` : meta.sessionId}
                          value={meta.searchValue}
                          data-slot={`command-session-${meta.sessionId}`}
                          onSelect={() => {
                            archive.setViewing(false);
                            handleSelectSession(meta.sessionId, entryNodeId);
                          }}
                        >
                          <MessageSquare
                            className={cn(
                              'size-4',
                              meta.isActive ? 'text-emphasis' : 'text-muted-foreground',
                            )}
                            strokeWidth={1.75}
                          />
                          <span className="min-w-0 flex-1 truncate">{meta.title}</span>
                          {showCrossDeviceSessionBadge && deviceAlias ? (
                            <span
                              data-slot="command-session-device-badge"
                              className="inline-flex max-w-[116px] shrink-0 items-center gap-1 rounded bg-muted/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
                            >
                              <span
                                aria-hidden="true"
                                className="size-1.5 shrink-0 rounded-full"
                                style={{
                                  backgroundColor: deviceTone
                                    ? deviceTone.dotColor
                                    : 'var(--muted-foreground)',
                                }}
                              />
                              <span className="truncate">{deviceAlias}</span>
                            </span>
                          ) : null}
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                            {meta.projectName}
                          </span>
                          {meta.isPinned ? (
                            <Pin
                              className="size-3.5 shrink-0 text-muted-foreground"
                              strokeWidth={1.75}
                            />
                          ) : null}
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>

                  {anyArchiveSupported && search.trim() && aggregatedArchivedSessions.length > 0 && (
                    <CommandGroup heading={t('commandPalette.groups.archivedSessions')}>
                      {aggregatedArchivedSessions.map((session) => {
                        const entryNodeId = session.nodeId;
                        const ownerDevice = entryNodeId ? devicesById[entryNodeId] : undefined;
                        const deviceAlias = ownerDevice
                          ? resolveDeviceDisplayName(ownerDevice, localFallbackLabel)
                          : entryNodeId || undefined;
                        const deviceTone = ownerDevice
                          ? resolveDeviceColorTone(ownerDevice.colorToken)
                          : null;
                        const meta = resolveCommandSessionMeta(
                          session,
                          localSessionAliases,
                          [],
                          activeSessionId,
                          t,
                          {
                            nodeId: entryNodeId,
                            deviceAlias: showCrossDeviceSessionBadge ? deviceAlias : undefined,
                            activeSessionNodeId: activeSessionKey?.nodeId,
                          },
                        );
                        return (
                          <CommandItem
                            key={entryNodeId ? `archive::${entryNodeId}::${session.sessionId}` : session.sessionId}
                            value={`archive:${meta.searchValue} ${session.title} ${session.tags.map((tag) => tag.name).join(' ')}`}
                            onSelect={() => {
                              archive.setViewing(true);
                              handleSelectSession(session.sessionId, entryNodeId);
                            }}
                          >
                            <span className="min-w-0 flex-1 truncate">{meta.title}</span>
                            {showCrossDeviceSessionBadge && deviceAlias ? (
                              <span
                                data-slot="command-session-device-badge"
                                className="inline-flex max-w-[116px] shrink-0 items-center gap-1 rounded bg-muted/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
                              >
                                <span
                                  aria-hidden="true"
                                  className="size-1.5 shrink-0 rounded-full"
                                  style={{
                                    backgroundColor: deviceTone
                                      ? deviceTone.dotColor
                                      : 'var(--muted-foreground)',
                                  }}
                                />
                                <span className="truncate">{deviceAlias}</span>
                              </span>
                            ) : null}
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {t('commandPalette.archivedBadge', { project: meta.projectName })}
                            </span>
                          </CommandItem>
                        );
                      })}
                    </CommandGroup>
                  )}
                  <CommandSeparator />

                  {/* 第二组：右侧面板动作 */}
                  <CommandGroup heading={t('commandPalette.groups.rightSide')}>
                    {rightSideItems.map(renderActionCommandItem)}
                  </CommandGroup>

                  {pluginWindowItems.length > 0 ? (
                    <>
                      <CommandSeparator />
                      <CommandGroup heading={t('commandPalette.groups.pluginWindows')}>
                        {pluginWindowItems.map(renderActionCommandItem)}
                      </CommandGroup>
                    </>
                  ) : null}

                  <CommandSeparator />

                  {/* 第三组：工作台与视图动作 */}
                  <CommandGroup heading={t('commandPalette.groups.workbench')}>
                    {workbenchItems.map(renderActionCommandItem)}
                  </CommandGroup>

                  <CommandSeparator />

                  {/* 第四组：节点与连接 */}
                  <CommandGroup heading={t('commandPalette.groups.nodes')}>
                    {nodeItems.map(renderActionCommandItem)}
                  </CommandGroup>
                </CommandList>

                <div className="flex items-center justify-between border-t border-border bg-[var(--sidebar)] px-3.5 py-2 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-border bg-card px-1 font-mono text-[10px] text-foreground">
                      ↑↓
                    </kbd>
                    <span>{t('commandPalette.footer.select')}</span>
                    <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-border bg-card px-1 font-mono text-[10px] text-foreground">
                      ↵
                    </kbd>
                    <span>{t('commandPalette.footer.execute')}</span>
                    <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-border bg-card px-1 font-mono text-[10px] text-foreground">
                      Esc
                    </kbd>
                    <span>{t('commandPalette.footer.close')}</span>
                  </span>
                  <span className="font-serif text-[12.5px] italic text-emphasis">Verdor</span>
                </div>
              </Command>
            </ModalLayerContext.Provider>
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};
CommandPalette.displayName = 'CommandPalette';

// ==============================
// 私有渲染辅助函数
// ==============================

// 渲染单个由命令条目描述生成的可执行 CommandItem 节点。
function renderActionCommandItem(item: CommandActionItem): React.ReactElement {
  const Icon = item.icon;
  const deviceTone = item.deviceColorToken ? resolveDeviceColorTone(item.deviceColorToken) : null;
  return (
    <CommandItem
      key={item.key}
      value={item.value}
      data-slot={item.dataSlot}
      onSelect={item.onSelect}
    >
      {deviceTone ? (
        <span
          aria-hidden="true"
          className="mx-1 size-2 shrink-0 rounded-full"
          style={{ backgroundColor: deviceTone.dotColor }}
        />
      ) : (
        <Icon
          className={cn('size-4', item.iconClassName ?? 'text-muted-foreground')}
          strokeWidth={1.75}
        />
      )}
      <span className="truncate">{item.label}</span>
      {item.selected ? (
        <Check className="ml-auto size-3.5 text-emphasis" strokeWidth={1.75} />
      ) : item.shortcut !== undefined ? (
        <CommandShortcut>{item.shortcut}</CommandShortcut>
      ) : item.trailingTag !== undefined ? (
        <span className="ml-auto font-mono text-[11px] text-muted-foreground">
          {item.trailingTag}
        </span>
      ) : null}
    </CommandItem>
  );
}

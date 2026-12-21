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
import { ModalLayerContext, ModalOcclusionTracker } from '@/components/ui/modal-layer-context';
import { useTerminalTasks } from '@/features/terminal/useTerminalTasks';
import { formatKeybindingHint } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { defaultFilter } from 'cmdk';
import { useArchiveStore } from '@/stores/archive.store';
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
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);
  const selectSession = useSessionStore((s) => s.selectSession);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const nodes = useConnectionStore((s) => s.nodes);
  const connected = useConnectionStore((s) => s.connection.status === 'connected');
  const { workspaceRoot } = useTerminalTasks();
  const createWorkspaceShell = React.useCallback(() => {
    void useTerminalStore.getState().createUserTerminal({ workspaceRoot, cols: 80, rows: 24 })
      .catch((error: unknown) => pushToast(error instanceof Error ? error.message : '创建终端失败', 'error'));
  }, [pushToast, workspaceRoot]);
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
  const isSessionRoute = location.pathname.includes('/sessions/');

  const guardedOpenModuleInPane = React.useCallback(
    (paneIndex: 0 | 1, moduleId: Parameters<typeof openModuleInPane>[1]) => {
      if (!isSessionRoute) {
        pushToast('开启对话后可使用右侧协作面板');
        return;
      }
      openModuleInPane(paneIndex, moduleId);
    },
    [isSessionRoute, openModuleInPane, pushToast],
  );

  const guardedSetRightOpen = React.useCallback(
    (nextOpen: boolean) => {
      if (nextOpen && !isSessionRoute) {
        pushToast('开启对话后可使用右侧协作面板');
        return;
      }
      setRightOpen(nextOpen);
    },
    [isSessionRoute, pushToast, setRightOpen],
  );

  const guardedToggleRight = React.useCallback(() => {
    if (!isSessionRoute) {
      pushToast('开启对话后可使用右侧协作面板');
      return;
    }
    toggleRight();
  }, [isSessionRoute, pushToast, toggleRight]);

  const guardedToggleRightSplit = React.useCallback(() => {
    if (!isSessionRoute) {
      pushToast('开启对话后可使用右侧协作面板');
      return;
    }
    toggleRightSplit();
  }, [isSessionRoute, pushToast, toggleRightSplit]);

  const sortedSessions = React.useMemo(
    () => sortCommandPaletteSessions(sessions.filter((s) => !Number(s.archivedUnixMs)), pinnedSessionIds, search.trim() ? sessions.length : 40),
    [sessions, pinnedSessionIds, search],
  );

  const runAndClose = React.useCallback(
    (action: () => void) => {
      setOpen(false);
      action();
    },
    [setOpen],
  );

  const handleNewSession = React.useCallback(() => {
    runAndClose(() => {
      openNewSessionDraft();
      React.startTransition(() => {
        if (effectiveNodeId) {
          void navigate({ to: '/nodes/$nodeId', params: { nodeId: effectiveNodeId } });
        } else {
          void navigate({ to: '/connect' });
        }
      });
    });
  }, [effectiveNodeId, navigate, openNewSessionDraft, runAndClose]);

  const handleSelectSession = React.useCallback(
    (sessionId: string) => {
      runAndClose(() => {
        React.startTransition(() => {
          if (effectiveNodeId) {
            void navigate({
              to: '/nodes/$nodeId/sessions/$sessionId',
              params: { nodeId: effectiveNodeId, sessionId },
            });
          } else {
            void selectSession(sessionId);
          }
        });
      });
    },
    [effectiveNodeId, navigate, runAndClose, selectSession],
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

  const openDiagnosticsModal = React.useCallback(() => {
    setDiagnosticsModalOpen(true);
  }, [setDiagnosticsModalOpen]);

  const openExportLogsModal = React.useCallback(() => {
    setExportLogsModalOpen(true);
  }, [setExportLogsModalOpen]);

  const { rightSideItems, workbenchItems, nodeItems } = React.useMemo(
    () =>
      buildCommandPaletteActionGroups({
        effectiveNodeId,
        activeNodeId,
        nodes,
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
        openExportLogsModal,
        openSettingsModal,
        navigateTo: ({ to, params, search }) => {
          void navigate({ to: to as never, params: params as never, search: search as never });
        },
      }),
    [
      effectiveNodeId,
      activeNodeId,
      nodes,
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
            aria-label="全局命令面板"
            style={{ boxShadow: 'var(--shadow-float-panel)' }}
            className={cn(
              'verdor-modal-popup pointer-events-auto w-full max-w-[560px] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground select-none focus:outline-none',
              className,
            )}
          >
            <ModalLayerContext.Provider value={true}>
              <DialogPrimitive.Title className="sr-only">全局命令面板</DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">
                搜索最近对话、右侧协作面板模块、工作台视图动作与节点连接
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
                      placeholder="搜索对话、右侧模块（Git / 文件系统 / 看板 / 终端 / 浏览器）或工作台动作…"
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
                      <span>未找到匹配的对话或命令</span>
                    </div>
                  </CommandEmpty>

                  {/* 第一组：最近对话与项目 */}
                  <CommandGroup heading="最近对话与项目">
                    <CommandItem value="新建对话 new chat session" onSelect={handleNewSession}>
                      <Plus className="size-4 text-primary" strokeWidth={1.75} />
                      <span className="truncate font-medium">新建对话</span>
                      <CommandShortcut>{shortcutNewChat}</CommandShortcut>
                    </CommandItem>

                    {sortedSessions.map((session) => {
                      const meta = resolveCommandSessionMeta(
                        session,
                        localSessionAliases,
                        pinnedSessionIds,
                        activeSessionId,
                      );
                      return (
                        <CommandItem
                          key={meta.sessionId}
                          value={meta.searchValue}
                          onSelect={() => { archive.setViewing(false); handleSelectSession(meta.sessionId); }}
                        >
                          <MessageSquare
                            className={cn(
                              'size-4',
                              meta.isActive ? 'text-primary' : 'text-muted-foreground',
                            )}
                            strokeWidth={1.75}
                          />
                          <span className="min-w-0 flex-1 truncate">{meta.title}</span>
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

                  {archive.supported && search.trim() && (
                    <CommandGroup heading="已归档对话">
                      {archive.items.map((session) => {
                        const meta = resolveCommandSessionMeta(session, localSessionAliases, [], activeSessionId);
                        return <CommandItem key={session.sessionId} value={`archive:${meta.searchValue} ${session.title} ${session.tags.map((tag) => tag.name).join(' ')}`}
                          onSelect={() => { archive.setViewing(true); handleSelectSession(session.sessionId); }}>
                          <span className="truncate">{meta.title}</span>
                          <span className="ml-auto text-xs text-muted-foreground">已归档 · {meta.projectName}</span>
                        </CommandItem>;
                      })}
                    </CommandGroup>
                  )}
                  <CommandSeparator />

                  {/* 第二组：右侧面板动作 */}
                  <CommandGroup heading="右侧面板动作">
                    {rightSideItems.map(renderActionCommandItem)}
                  </CommandGroup>

                  <CommandSeparator />

                  {/* 第三组：工作台与视图动作 */}
                  <CommandGroup heading="工作台与视图动作">
                    {workbenchItems.map(renderActionCommandItem)}
                  </CommandGroup>

                  <CommandSeparator />

                  {/* 第四组：节点与连接 */}
                  <CommandGroup heading="节点与连接">
                    {nodeItems.map(renderActionCommandItem)}
                  </CommandGroup>
                </CommandList>

                <div className="flex items-center justify-between border-t border-border bg-[var(--sidebar)] px-3.5 py-2 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-border bg-card px-1 font-mono text-[10px] text-foreground">
                      ↑↓
                    </kbd>
                    <span>选择</span>
                    <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-border bg-card px-1 font-mono text-[10px] text-foreground">
                      ↵
                    </kbd>
                    <span>执行</span>
                    <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-border bg-card px-1 font-mono text-[10px] text-foreground">
                      Esc
                    </kbd>
                    <span>关闭</span>
                  </span>
                  <span className="font-serif text-[12.5px] italic text-primary">Verdor</span>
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
  return (
    <CommandItem
      key={item.key}
      value={item.value}
      data-slot={item.dataSlot}
      onSelect={item.onSelect}
    >
      <Icon
        className={cn('size-4', item.iconClassName ?? 'text-muted-foreground')}
        strokeWidth={1.75}
      />
      <span className="truncate">{item.label}</span>
      {item.selected ? (
        <Check className="ml-auto size-3.5 text-primary" strokeWidth={1.75} />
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

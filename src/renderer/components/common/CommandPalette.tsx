import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useLocation, useNavigate } from '@tanstack/react-router';
import {
  Check,
  CircleOff,
  FolderTree,
  Gauge,
  GitBranch,
  Globe,
  Kanban,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pin,
  Plus,
  Rows2,
  Search,
  Server,
  Settings,
  Sparkles,
  SquareTerminal,
  Sun,
} from 'lucide-react';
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
import { extractProjectName } from '@/lib/format';
import { formatKeybindingHint } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import {
  RIGHT_SIDE_MODULES,
  useUiStore,
  type MotionMode,
  type RightSideModuleId,
} from '@/stores/ui.store';

export interface CommandPaletteProps {
  className?: string;
}

const MODULE_ICONS: Record<
  RightSideModuleId,
  React.ComponentType<{ className?: string; strokeWidth?: number }>
> = {
  git: GitBranch,
  files: FolderTree,
  board: Kanban,
  terminal: SquareTerminal,
  browser: Globe,
};

const MOTION_OPTIONS: ReadonlyArray<{
  mode: Exclude<MotionMode, 'system'>;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { mode: 'full', label: '动效档位：完整动效 (full)', icon: Sparkles },
  { mode: 'reduced', label: '动效档位：减弱动效 (reduced)', icon: Gauge },
  { mode: 'off', label: '动效档位：关闭动效 (off)', icon: CircleOff },
];

function extractNodeIdFromPath(pathname: string): string | null {
  const match = /^\/nodes\/([^/]+)/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * Global Command Palette (`⌘K` / `Ctrl+K`, `Z-40`, design/0007 §2 & §4.3):
 * - Top-offset floating dialog (`top-[16vh]`, `max-w-[560px]`, `z-[var(--z-modal)]`) with focus trap.
 * - 4 curated groups: recent sessions & projects, Right Side actions, workbench & view actions, nodes & connection.
 * - Uses Lucide 1.75px stroke icons consistently across all command rows.
 */
export const CommandPalette: React.FC<CommandPaletteProps> = ({ className }) => {
  const navigate = useNavigate();
  const location = useLocation();

  const open = useUiStore((s) => s.commandPaletteOpen);
  const setOpen = useUiStore((s) => s.setCommandPaletteOpen);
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
  const openModuleInPane = useUiStore((s) => s.openModuleInPane);
  const pinnedSessionIds = useUiStore((s) => s.pinnedSessionIds);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const pushToast = useUiStore((s) => s.pushToast);

  const sessions = useSessionStore((s) => s.sessions);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);
  const selectSession = useSessionStore((s) => s.selectSession);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const nodes = useConnectionStore((s) => s.nodes);

  const [search, setSearch] = React.useState('');

  React.useEffect(() => {
    if (open) {
      setSearch('');
    }
  }, [open]);

  const effectiveNodeId = activeNodeId ?? extractNodeIdFromPath(location.pathname);

  const sortedSessions = React.useMemo(() => {
    const pinnedSet = new Set(pinnedSessionIds);
    return [...sessions]
      .sort((a, b) => {
        const aPinned = pinnedSet.has(a.sessionId) ? 1 : 0;
        const bPinned = pinnedSet.has(b.sessionId) ? 1 : 0;
        if (aPinned !== bPinned) return bPinned - aPinned;
        const ta = Number.parseInt(a.updatedUnixMs || a.createdUnixMs || '0', 10) || 0;
        const tb = Number.parseInt(b.updatedUnixMs || b.createdUnixMs || '0', 10) || 0;
        return tb - ta;
      })
      .slice(0, 40);
  }, [sessions, pinnedSessionIds]);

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
      if (effectiveNodeId) {
        void navigate({
          to: '/nodes/$nodeId',
          params: { nodeId: effectiveNodeId },
        });
      } else {
        void navigate({ to: '/connect' });
      }
    });
  }, [effectiveNodeId, navigate, openNewSessionDraft, runAndClose]);

  const handleSelectSession = React.useCallback(
    (sessionId: string) => {
      runAndClose(() => {
        if (effectiveNodeId) {
          void navigate({
            to: '/nodes/$nodeId/sessions/$sessionId',
            params: { nodeId: effectiveNodeId, sessionId },
          });
        } else {
          void selectSession(sessionId);
        }
      });
    },
    [effectiveNodeId, navigate, runAndClose, selectSession],
  );

  const handleOpenModule = React.useCallback(
    (moduleId: RightSideModuleId) => {
      runAndClose(() => {
        openModuleInPane(0, moduleId);
      });
    },
    [openModuleInPane, runAndClose],
  );

  const handleToggleSplit = React.useCallback(() => {
    runAndClose(() => {
      if (!rightOpen) {
        setRightOpen(true);
      }
      toggleRightSplit();
    });
  }, [rightOpen, runAndClose, setRightOpen, toggleRightSplit]);

  const handleToggleTheme = React.useCallback(() => {
    runAndClose(() => {
      const next = resolvedTheme === 'dark' ? 'light' : 'dark';
      setTheme(next);
      pushToast(next === 'dark' ? '已切换至墨竹夜露（暗色主题）' : '已切换至日和竹影（浅色主题）');
    });
  }, [pushToast, resolvedTheme, runAndClose, setTheme]);

  const handleSelectMotion = React.useCallback(
    (mode: Exclude<MotionMode, 'system'>) => {
      runAndClose(() => {
        setMotionMode(mode);
        const label =
          mode === 'full' ? '完整动效' : mode === 'reduced' ? '减弱动效' : '关闭动效';
        pushToast(`动效档位已切换为：${label}`);
      });
    },
    [pushToast, runAndClose, setMotionMode],
  );

  const handleOpenConnect = React.useCallback(() => {
    runAndClose(() => {
      void navigate({ to: '/connect' });
    });
  }, [navigate, runAndClose]);

  const handleOpenSettings = React.useCallback(() => {
    runAndClose(() => {
      if (effectiveNodeId) {
        void navigate({
          to: '/nodes/$nodeId/settings',
          params: { nodeId: effectiveNodeId },
        });
      } else {
        pushToast('请先连接节点后再打开偏好设置', 'warning');
        void navigate({ to: '/connect' });
      }
    });
  }, [effectiveNodeId, navigate, pushToast, runAndClose]);

  const handleSwitchNode = React.useCallback(
    (nodeId: string) => {
      runAndClose(() => {
        void navigate({
          to: '/nodes/$nodeId',
          params: { nodeId },
        });
      });
    },
    [navigate, runAndClose],
  );

  const shortcutNewChat = React.useMemo(() => formatKeybindingHint('mod+n'), []);
  const shortcutSidebar = React.useMemo(() => formatKeybindingHint('mod+\\'), []);
  const shortcutRight = React.useMemo(() => formatKeybindingHint('mod+.'), []);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          data-slot="command-palette-overlay"
          className="zephyr-overlay fixed inset-0 z-[var(--z-modal)] bg-black/25 dark:bg-black/45"
        />
        <div
          data-slot="command-palette-positioner"
          className="pointer-events-none fixed inset-0 z-[var(--z-modal)] flex items-start justify-center px-4 pt-[16vh]"
        >
          <DialogPrimitive.Content
            data-slot="command-palette"
            aria-label="全局命令面板"
            onEscapeKeyDown={(event) => {
              // Consume Escape here so WorkbenchShell's global Escape stack never dismisses a second layer.
              event.preventDefault();
              setOpen(false);
            }}
            style={{ boxShadow: 'var(--shadow-float-panel)' }}
            className={cn(
              'zephyr-dialog-content pointer-events-auto w-full max-w-[560px] overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground focus:outline-none',
              className,
            )}
          >
            <DialogPrimitive.Title className="sr-only">全局命令面板</DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">
              搜索最近对话、右侧协作面板模块、工作台视图动作与节点连接
            </DialogPrimitive.Description>

            <Command
              loop
              className="rounded-2xl bg-popover [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group]]:px-1.5 [&_[cmdk-item]]:px-2.5 [&_[cmdk-item]]:py-2"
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

                {/* Group 1: 最近对话与项目 */}
                <CommandGroup heading="最近对话与项目">
                  <CommandItem
                    value="新建对话 new chat session"
                    onSelect={handleNewSession}
                  >
                    <Plus className="size-4 text-primary" strokeWidth={1.75} />
                    <span className="truncate font-medium">新建对话</span>
                    <CommandShortcut>{shortcutNewChat}</CommandShortcut>
                  </CommandItem>

                  {sortedSessions.map((session) => {
                    const alias = localSessionAliases[session.sessionId]?.trim();
                    const title = alias || session.title?.trim() || '未命名对话';
                    const projectName = session.workspaceRoot
                      ? extractProjectName(session.workspaceRoot)
                      : '未绑定工作区';
                    const isPinned = pinnedSessionIds.includes(session.sessionId);
                    const isActive = session.sessionId === activeSessionId;

                    return (
                      <CommandItem
                        key={session.sessionId}
                        value={`${title} ${projectName} ${session.sessionId}`}
                        onSelect={() => handleSelectSession(session.sessionId)}
                      >
                        <MessageSquare
                          className={cn(
                            'size-4',
                            isActive ? 'text-primary' : 'text-muted-foreground',
                          )}
                          strokeWidth={1.75}
                        />
                        <span className="min-w-0 flex-1 truncate">{title}</span>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          {projectName}
                        </span>
                        {isPinned ? (
                          <Pin
                            className="size-3.5 shrink-0 text-muted-foreground"
                            strokeWidth={1.75}
                          />
                        ) : null}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>

                <CommandSeparator />

                {/* Group 2: 右侧面板动作 */}
                <CommandGroup heading="右侧面板动作">
                  {RIGHT_SIDE_MODULES.map((mod) => {
                    const ModIcon = MODULE_ICONS[mod.id];
                    return (
                      <CommandItem
                        key={mod.id}
                        value={`打开右侧面板 ${mod.label} ${mod.id} ${mod.description}`}
                        onSelect={() => handleOpenModule(mod.id)}
                      >
                        <ModIcon className="size-4 text-muted-foreground" strokeWidth={1.75} />
                        <span className="truncate">打开 {mod.label}</span>
                        <span className="ml-auto font-mono text-[11px] text-muted-foreground">
                          {mod.id}
                        </span>
                      </CommandItem>
                    );
                  })}

                  <CommandItem
                    value="切换右侧面板一分二 上下双面板 split right side"
                    onSelect={handleToggleSplit}
                  >
                    <Rows2 className="size-4 text-muted-foreground" strokeWidth={1.75} />
                    <span className="truncate">
                      {rightSplit ? '合并右侧面板（关闭一分二）' : '切换右侧面板一分二（上下双面板）'}
                    </span>
                    <CommandShortcut>Split</CommandShortcut>
                  </CommandItem>

                  <CommandItem
                    value="展开 收起 右侧面板 toggle right side"
                    onSelect={() => runAndClose(toggleRight)}
                  >
                    {rightOpen ? (
                      <PanelRightClose className="size-4 text-muted-foreground" strokeWidth={1.75} />
                    ) : (
                      <PanelRightOpen className="size-4 text-muted-foreground" strokeWidth={1.75} />
                    )}
                    <span className="truncate">
                      {rightOpen ? '收起右侧面板' : '展开右侧面板'}
                    </span>
                    <CommandShortcut>{shortcutRight}</CommandShortcut>
                  </CommandItem>
                </CommandGroup>

                <CommandSeparator />

                {/* Group 3: 工作台与视图动作 */}
                <CommandGroup heading="工作台与视图动作">
                  <CommandItem
                    value="切换明暗主题 日和竹影 墨竹夜露 theme dark light"
                    onSelect={handleToggleTheme}
                  >
                    {resolvedTheme === 'dark' ? (
                      <Sun className="size-4 text-muted-foreground" strokeWidth={1.75} />
                    ) : (
                      <Moon className="size-4 text-muted-foreground" strokeWidth={1.75} />
                    )}
                    <span className="truncate">
                      {resolvedTheme === 'dark'
                        ? '切换至日和竹影（浅色主题）'
                        : '切换至墨竹夜露（暗色主题）'}
                    </span>
                  </CommandItem>

                  <CommandItem
                    value="折叠 展开 侧边栏 toggle sidebar"
                    onSelect={() => runAndClose(toggleSidebar)}
                  >
                    {sidebarOpen ? (
                      <PanelLeftClose className="size-4 text-muted-foreground" strokeWidth={1.75} />
                    ) : (
                      <PanelLeftOpen className="size-4 text-muted-foreground" strokeWidth={1.75} />
                    )}
                    <span className="truncate">
                      {sidebarOpen ? '折叠左侧边栏' : '展开左侧边栏'}
                    </span>
                    <CommandShortcut>{shortcutSidebar}</CommandShortcut>
                  </CommandItem>

                  {MOTION_OPTIONS.map(({ mode, label, icon: MotionIcon }) => {
                    const isSelected = motionMode === mode || (motionMode === 'system' && resolvedMotionMode === mode);
                    return (
                      <CommandItem
                        key={mode}
                        value={`切换动效档位 ${label} motion ${mode}`}
                        onSelect={() => handleSelectMotion(mode)}
                      >
                        <MotionIcon className="size-4 text-muted-foreground" strokeWidth={1.75} />
                        <span className="truncate">{label}</span>
                        {isSelected ? (
                          <Check className="ml-auto size-3.5 text-primary" strokeWidth={1.75} />
                        ) : null}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>

                <CommandSeparator />

                {/* Group 4: 节点与连接 */}
                <CommandGroup heading="节点与连接">
                  {nodes.map((node) => (
                    <CommandItem
                      key={node.nodeId}
                      value={`切换节点 ${node.label} ${node.nodeId} ${node.hostname ?? ''}`}
                      onSelect={() => handleSwitchNode(node.nodeId)}
                    >
                      <Server
                        className={cn(
                          'size-4',
                          node.nodeId === activeNodeId ? 'text-primary' : 'text-muted-foreground',
                        )}
                        strokeWidth={1.75}
                      />
                      <span className="truncate">节点：{node.label}</span>
                      {node.nodeId === activeNodeId ? (
                        <Check className="ml-auto size-3.5 text-primary" strokeWidth={1.75} />
                      ) : (
                        <span className="ml-auto font-mono text-[11px] text-muted-foreground">
                          {node.status}
                        </span>
                      )}
                    </CommandItem>
                  ))}

                  <CommandItem
                    value="节点与连接 connect daemon hub remote local"
                    onSelect={handleOpenConnect}
                  >
                    <Server className="size-4 text-muted-foreground" strokeWidth={1.75} />
                    <span className="truncate">打开节点与连接</span>
                  </CommandItem>

                  <CommandItem
                    value="偏好设置 settings harnesses models diagnostics"
                    onSelect={handleOpenSettings}
                  >
                    <Settings className="size-4 text-muted-foreground" strokeWidth={1.75} />
                    <span className="truncate">打开偏好设置</span>
                  </CommandItem>
                </CommandGroup>
              </CommandList>

              <div className="flex items-center justify-between border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
                <span>↑↓ 选择 · ↵ 执行 · Esc 关闭</span>
                <span className="font-mono">Zephyr Command</span>
              </div>
            </Command>
          </DialogPrimitive.Content>
        </div>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};
CommandPalette.displayName = 'CommandPalette';

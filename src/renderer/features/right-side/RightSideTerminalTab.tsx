import { useEffect, useRef, useState } from 'react';
import { Pause, Play, Plus, Search, Square, SquareTerminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { XtermViewport } from '@/features/terminal/XtermViewport';
import { useTerminalTasks } from '@/features/terminal/useTerminalTasks';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

export interface RightSideTerminalTabProps {
  paneIdx?: 0 | 1;
  /** 保活宿主可显式传递实际可见性。省略时跟随右侧面板所选标签。 */
  visible?: boolean;
}

/** Right Side 紧凑终端页。宿主保持组件挂载，仅改变可见性（`design/0007`、`design/0008`）。 */
export function RightSideTerminalTab({ paneIdx = 0, visible }: RightSideTerminalTabProps = {}) {
  const { workspaceRoot, canonicalRoot, sessionId } = useTerminalTasks();
  const panelVisible = useUiStore((state) =>
    state.rightOpen && state.panes[paneIdx].activeTab === 'terminal' && (paneIdx === 0 || state.rightSplit));
  const connected = useConnectionStore((state) => state.connection.status === 'connected');
  const allTasks = useTerminalStore((state) => state.tasks);
  const activeTaskId = useTerminalStore((state) => state.activeTaskId);
  const userTasks = allTasks.filter((task) => task.scope === 'TASK_SCOPE_WORKSPACE' && task.workspaceRoot === canonicalRoot);
  const agentTasks = allTasks.filter((task) => sessionId && task.scope === 'TASK_SCOPE_SESSION' && task.sessionId === sessionId);
  const tasks = [...userTasks, ...agentTasks];
  const groups = [['用户终端', userTasks], ['Agent 后台', agentTasks]] as const;
  const selected = tasks.find((task) => task.taskId === activeTaskId) ?? tasks[0];
  const selectedId = selected?.taskId;
  const running = selected?.status === 'TASK_STATUS_RUNNING';
  const paused = useTerminalStore((state) => Boolean(selectedId && state.scrollPausedTaskIds[selectedId]));
  const searchOpen = useTerminalStore((state) => Boolean(selectedId && state.searchOpenByTaskId[selectedId]));
  const canAttachPty = getPlatformCapabilities().canAttachPty;
  const canAttach = connected && canAttachPty;
  const shown = panelVisible && visible !== false;
  const [creating, setCreating] = useState(false);
  const [forceAvailable, setForceAvailable] = useState<ReadonlySet<string>>(() => new Set());
  const stopTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [error, setError] = useState('');

  useEffect(() => {
    if (!connected || !workspaceRoot) return;
    const workspace = useWorkspaceStore.getState();
    workspace.setExpandedDirs(workspaceRoot, workspace.expandedDirs[workspaceRoot] ?? []);
  }, [connected, workspaceRoot]);

  useEffect(() => {
    const timers = stopTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const create = async () => {
    setCreating(true);
    setError('');
    try {
      await useTerminalStore.getState().createUserTerminal({ workspaceRoot, cols: 80, rows: 24 });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '创建终端失败');
    } finally {
      setCreating(false);
    }
  };

  const stop = async (taskId: string, force: boolean) => {
    setError('');
    if (!force && !stopTimers.current.has(taskId) && !forceAvailable.has(taskId)) {
      stopTimers.current.set(taskId, setTimeout(() => {
        stopTimers.current.delete(taskId);
        const task = useTerminalStore.getState().tasks.find((item) => item.taskId === taskId);
        if (task?.status === 'TASK_STATUS_RUNNING') setForceAvailable((previous) => new Set([...previous, taskId]));
      }, 3000));
    }
    try {
      const result = await useTerminalStore.getState().killTask(taskId, force);
      if (!result.ok) setError(result.message || '无法停止终端');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法停止终端');
    }
  };

  return (
    <section aria-label="终端" className="h-full min-h-0 min-w-0 flex-col select-none" style={{ display: shown ? 'flex' : 'none' }}>
      <header className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-2 py-1.5">
        <div className="relative flex h-7 min-w-28 flex-1 items-center gap-1.5 rounded-md border border-border bg-background/80 px-2">
          <span
            aria-hidden="true"
            className={
              running
                ? 'size-1.5 shrink-0 rounded-full bg-primary'
                : 'size-1.5 shrink-0 rounded-full bg-muted-foreground/45'
            }
          />
          <select aria-label="选择终端" value={selectedId ?? ''} disabled={!tasks.length}
            className="h-full min-w-0 flex-1 truncate bg-transparent font-mono text-[11.5px] text-foreground outline-none"
            onChange={(event) => useTerminalStore.getState().setActiveTask(event.target.value)}>
            {!tasks.length && <option value="">选择终端</option>}
            {groups.map(([label, entries]) => entries.length > 0 && (
                <optgroup key={label} label={label}>
                  {entries.map((task) => (
                    <option key={task.taskId} value={task.taskId}>
                      {task.title || task.command || 'Shell'}
                      {task.status !== 'TASK_STATUS_RUNNING' ? ` · 退出码 ${task.exitCode}` : ''}
                    </option>
                  ))}
                </optgroup>
            ))}
          </select>
          {selected ? (
            <StatusMicroBadge tone={running ? 'primary' : 'muted'}>
              {running ? '运行中' : `退出 ${selected.exitCode}`}
            </StatusMicroBadge>
          ) : null}
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="新建用户终端" title="新建用户终端"
          disabled={!canAttach || !workspaceRoot || creating} onClick={() => void create()}><Plus /></Button>
        <Button variant="ghost" size="icon-sm" aria-label="查找" title="查找（⌘F）" aria-pressed={searchOpen} disabled={!selectedId}
          onClick={() => selectedId && useTerminalStore.getState().setSearchOpen(selectedId, !searchOpen)}><Search /></Button>
        <Button variant="ghost" size="icon-sm" aria-label={paused ? '恢复跟随' : '暂停滚屏'}
          title={paused ? '恢复跟随' : '暂停滚屏'} aria-pressed={paused} disabled={!selectedId}
          onClick={() => selectedId && useTerminalStore.getState().toggleScrollPaused(selectedId)}>
          {paused ? <Play /> : <Pause />}
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="停止进程" title="停止进程"
          disabled={!canAttach || !running} onClick={() => selectedId && void stop(selectedId, false)}><Square /></Button>
        {running && selectedId && forceAvailable.has(selectedId) && (
          <Button variant="outline" size="sm" className="h-7 px-2 text-xs text-destructive" disabled={!canAttach}
            onClick={() => void stop(selectedId, true)}>强制终止</Button>
        )}
      </header>
      {!canAttachPty && <p className="border-b border-border bg-muted/45 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">网页端暂不支持交互式终端输入，仅可查看实时输出。</p>}
      {canAttachPty && !connected && <p className="border-b border-border bg-muted/45 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">连接服务后可使用工作区终端。</p>}
      {error && <p role="alert" className="border-b border-border bg-destructive/10 px-2.5 py-1.5 text-[11.5px] text-destructive">{error}</p>}
      <div className="relative min-h-0 flex-1 select-text">
        {!tasks.length && (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 px-4 text-center text-xs text-muted-foreground select-none">
            <span className="flex size-9 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <SquareTerminal className="size-4" aria-hidden="true" />
            </span>
            <p>{workspaceRoot ? '暂无终端或会话后台任务' : '尚未关联项目文件夹，关联后可新建工作区终端'}</p>
          </div>
        )}
        {tasks.map((task) => (
          <XtermViewport key={task.taskId} task={task} canAttach={canAttach} visible={shown && task.taskId === selectedId} />
        ))}
      </div>
      {tasks.length > 0 && (
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border/70 bg-muted/30 px-2.5 py-1 text-[10.5px] text-muted-foreground">
          <span className="truncate font-mono tabular">
            {selected?.scope === 'TASK_SCOPE_SESSION' ? '智能体后台' : '用户终端'} · {tasks.filter((t) => t.status === 'TASK_STATUS_RUNNING').length} 个活跃进程
          </span>
          <span className="shrink-0">切标签页保持运行不中断</span>
        </footer>
      )}
    </section>
  );
}

import { useEffect, useState } from 'react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { Globe, Square, SquareTerminal } from 'lucide-react';
import { durationLabel, type LiveTerminalItem } from '@/entities/live-overview/selectors';
import { useBrowserStore } from '@/stores/browser.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { BoardCard, BoardEmpty, boardActionClass } from './BoardCard';

export function TerminalsCard({
  terminals,
  paneIdx,
  embedded = false,
  overlay = false,
}: {
  terminals: readonly LiveTerminalItem[];
  paneIdx: 0 | 1;
  embedded?: boolean;
  overlay?: boolean;
}) {
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const [open, setOpen] = useState(false);
  const hasTerminals = terminals.length > 0;
  const firstPreview = terminals.find((item) => item.previewUrl && item.previewPort);

  useEffect(() => {
    if (!hasTerminals) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasTerminals]);

  return (
    <BoardCard
      dataSlot="board-terminals-card"
      title="终端"
      embedded={embedded}
      overlay={overlay}
      collapsible
      open={open}
      onToggle={() => setOpen((prev) => !prev)}
      liveTone={hasTerminals ? 'primary' : null}
      badge={
        !open && firstPreview?.previewUrl && firstPreview.previewPort ? (
          <span
            role="button"
            tabIndex={0}
            title={`在协作浏览器预览 :${firstPreview.previewPort}`}
            onClick={(event) => {
              event.stopPropagation();
              useBrowserStore.getState().openUrlInRightBrowser(firstPreview.previewUrl!);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                useBrowserStore.getState().openUrlInRightBrowser(firstPreview.previewUrl!);
              }
            }}
            className="inline-flex items-center gap-1 rounded-sm bg-primary/12 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-primary transition-colors duration-150 hover:bg-primary/20"
          >
            <Globe className="size-2.5 shrink-0" aria-hidden="true" />
            <span>:{firstPreview.previewPort}</span>
            <span className="hidden @[360px]:inline">预览</span>
          </span>
        ) : null
      }
      aside={<span className="font-mono text-[11px] tabular-nums">{terminals.length}</span>}
    >
      {!hasTerminals ? (
        <BoardEmpty>当前没有运行中的后台终端进程</BoardEmpty>
      ) : (
        <div className="flex flex-col divide-y divide-border/45">
          {terminals.map((item) => {
            const roleLabel = item.scope === 'agent' ? '协作任务' : '本地终端';
            const uptime = item.createdUnixMs
              ? durationLabel(now - item.createdUnixMs) || item.uptimeLabel
              : item.uptimeLabel;

            return (
              <div
                key={item.taskId}
                className="flex min-w-0 items-center justify-between gap-2 rounded-lg px-2 py-2 transition-colors duration-150 hover:bg-accent/40"
              >
                <button
                  type="button"
                  title={item.command}
                  onClick={() => {
                    useTerminalStore.getState().setActiveTask(item.taskId);
                    useUiStore.getState().openModuleInPane(paneIdx, 'terminal');
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <SquareTerminal className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-xs font-medium text-foreground">{item.title}</div>
                    <div className="truncate text-[11px] text-muted-foreground tabular-nums">
                      {[roleLabel, uptime].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-1">
                  {item.previewUrl && item.previewPort ? (
                    <button
                      type="button"
                      title={`在协作浏览器预览 :${item.previewPort}`}
                      onClick={() => useBrowserStore.getState().openUrlInRightBrowser(item.previewUrl!)}
                      className="inline-flex h-6 items-center gap-1 rounded-md bg-primary/12 px-1.5 font-mono text-[10.5px] font-medium text-primary transition-colors duration-150 hover:bg-primary/20"
                    >
                      <Globe className="size-3 shrink-0" aria-hidden="true" />
                      <span>:{item.previewPort}</span>
                      <span className="hidden @[360px]:inline">预览</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    aria-label={`停止 ${item.title}`}
                    title={`停止 ${item.title}`}
                    className={`${boardActionClass} size-6 min-h-0 justify-center p-0 hover:text-destructive`}
                    onClick={async () => {
                      setError('');
                      try {
                        const result = await useTerminalStore.getState().killTask(item.taskId);
                        if (!result.ok) setError(result.message || '无法停止终端');
                      } catch (cause) {
                        setError(cause instanceof Error ? cause.message : '无法停止终端');
                      }
                    }}
                  >
                    <Square className="size-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {error ? (
        <p role="alert" className="px-2 pt-1 text-xs text-destructive">
          <ErrorMessage error={error} action="停止终端失败" />
        </p>
      ) : null}
    </BoardCard>
  );
}

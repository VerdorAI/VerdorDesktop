import { Square, SquareTerminal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { durationLabel, type LiveTerminalItem } from '@/entities/live-overview/selectors';
import { useBrowserStore } from '@/stores/browser.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { BoardCard, BoardEmpty, boardActionClass, boardBadgeClass, boardRowClass } from './BoardCard';

export function TerminalsCard({ terminals, paneIdx }: { terminals: readonly LiveTerminalItem[]; paneIdx: 0 | 1 }) {
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const hasTerminals = terminals.length > 0;
  useEffect(() => {
    if (!hasTerminals) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasTerminals]);
  return (
    <BoardCard icon={SquareTerminal} title="终端">
      {!terminals.length && <BoardEmpty>暂无运行中的终端</BoardEmpty>}
      {terminals.map((item) => (
        <div key={item.taskId} className={boardRowClass}>
          <button type="button" title={item.command} className={`${boardActionClass} min-w-0 flex-1 justify-start text-foreground`}
            onClick={() => {
              useTerminalStore.getState().setActiveTask(item.taskId);
              useUiStore.getState().openModuleInPane(paneIdx, 'terminal');
            }}>
            <span className={boardBadgeClass}>{item.scope === 'agent' ? 'Agent PTY' : 'User PTY'}</span>
            <span className="truncate">{item.title}</span>
          </button>
          {item.uptimeLabel && <span className="shrink-0 text-xs text-muted-foreground">{item.createdUnixMs ? durationLabel(now - item.createdUnixMs) || item.uptimeLabel : item.uptimeLabel}</span>}
          {item.previewUrl && item.previewPort && (
            <button type="button" className={`${boardActionClass} font-mono text-primary`} title="在右侧浏览器预览"
              onClick={() => useBrowserStore.getState().openUrlInRightBrowser(item.previewUrl!)}>
              :{item.previewPort}
            </button>
          )}
          <button type="button" aria-label={`停止 ${item.title}`} className={boardActionClass}
            onClick={async () => {
              setError('');
              try {
                const result = await useTerminalStore.getState().killTask(item.taskId);
                if (!result.ok) setError(result.message || '无法停止终端');
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : '无法停止终端');
              }
            }}><Square className="size-3" /></button>
        </div>
      ))}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </BoardCard>
  );
}

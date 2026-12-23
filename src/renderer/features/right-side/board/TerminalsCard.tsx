import { useEffect, useState } from 'react';
import { Globe, Square, SquareTerminal } from 'lucide-react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { durationLabel, type LiveTerminalItem } from '@/entities/live-overview/selectors';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useBrowserStore } from '@/stores/browser.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { BoardCard, BoardCompleted, boardActionClass } from './BoardCard';
import { BoardActivity } from './BoardRecord';

function portButton(
  { running, previewPort, previewUrl }: LiveTerminalItem,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  if (!running || !previewUrl || !previewPort) return null;
  return (
    <button type="button" aria-label={t('board.terminals.previewPortAria', { port: previewPort })}
      onClick={() => useBrowserStore.getState().openUrlInRightBrowser(previewUrl)}
      className="inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] text-primary hover:bg-primary/20">
      <Globe size={12} aria-hidden />:{previewPort}
    </button>
  );
}

export function TerminalsCard({ terminals, paneIdx, embedded = false, overlay = false }: {
  terminals: readonly LiveTerminalItem[];
  paneIdx: 0 | 1;
  embedded?: boolean;
  overlay?: boolean;
}) {
  const { t } = useAppTranslation('rightSide');
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const [open, setOpen] = useState(true);
  const online = terminals.filter((task) => task.running);
  const completed = terminals.filter((task) => !task.running);
  const firstPreview = online.find((task) => task.previewUrl && task.previewPort);
  const ticking = open && online.some((task) => task.createdUnixMs);
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  if (!terminals.length) return null;

  async function stop(taskId: string) {
    setError('');
    try {
      const result = await useTerminalStore.getState().killTask(taskId);
      if (!result.ok) setError(result.message || t('board.terminals.cannotStop'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('board.terminals.cannotStop'));
    }
  }

  function renderTerminal(item: LiveTerminalItem) {
    const status = item.running ? 'running' : item.outcome ?? 'done';
    const label = {
      running: t('board.terminals.statusRunning'),
      done: t('board.terminals.statusDone'),
      cancelled: t('board.terminals.statusCancelled'),
      failed: t('board.terminals.statusFailed'),
    }[status];
    return (
      <BoardActivity key={item.taskId} icon={<SquareTerminal size={15} />} title={item.title}
        subtitle={
          item.projectName ||
          (item.scope === 'agent'
            ? t('board.terminals.collabTask')
            : t('board.terminals.localTerminal'))
        }
        status={status} label={label} detail={item.command}
        footer={
          item.exitCode != null
            ? t('board.terminals.exitCode', { code: item.exitCode })
            : item.previewUrl
        }
        time={item.running && item.createdUnixMs ? durationLabel(now - item.createdUnixMs) || item.uptimeLabel : item.uptimeLabel}
        onOpen={() => {
          useTerminalStore.getState().setActiveTask(item.taskId);
          useUiStore.getState().openModuleInPane(paneIdx, 'terminal');
        }}
        actions={item.running && <>
          {portButton(item, t)}
          <button type="button" aria-label={t('board.terminals.stopAria', { title: item.title })} onClick={() => stop(item.taskId)}
            className={`${boardActionClass} size-5 min-h-0 justify-center p-0 hover:text-destructive`}>
            <Square size={12} aria-hidden />
          </button>
        </>}
      />
    );
  }
  return (
    <BoardCard dataSlot="board-terminals-card" title={t('board.terminals.title')} icon={SquareTerminal}
      embedded={embedded} overlay={overlay} collapsible open={open} onToggle={() => setOpen(!open)}
      badge={!open && firstPreview && portButton(firstPreview, t)} aside={terminals.length}>
      {online.map(renderTerminal)}
      {completed.length > 0 && <BoardCompleted count={completed.length}>{completed.map(renderTerminal)}</BoardCompleted>}
      {error && <p role="alert" className="px-2 pt-1 text-xs text-destructive"><ErrorMessage error={error} action={t('board.terminals.stopFailed')} /></p>}
    </BoardCard>
  );
}

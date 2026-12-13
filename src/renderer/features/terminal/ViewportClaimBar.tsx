import { presentError } from '@/lib/presentError';
import { useState } from 'react';
import { Hand, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTerminalStore } from '@/stores/terminal.store';

interface ViewportClaimBarProps {
  taskId: string;
  ownsViewport: boolean;
  agent: boolean;
  unlocked: boolean;
  dimensions: () => { cols: number; rows: number };
}

/** 展示视口归属和 Agent 介入状态，并提供显式接管。 */
export function ViewportClaimBar({ taskId, ownsViewport, agent, unlocked, dimensions }: ViewportClaimBarProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (ownsViewport && !agent) return null;

  const claim = async () => {
    setBusy(true);
    setError('');
    try {
      const { cols, rows } = dimensions();
      const result = await useTerminalStore.getState().claimViewport(taskId, cols, rows);
      if (!result.ok) setError(result.message || '无法接管终端');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法接管终端');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shrink-0 space-y-1 border-b border-border bg-muted/60 px-2 py-1 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {!ownsViewport ? (
          <>
            <Lock className="size-3 shrink-0" />
            <span>{agent && !unlocked ? 'Agent 后台只读跟随' : '只读观察'}</span>
            <Button variant="outline" size="sm" className="h-6 px-2 text-xs" onClick={() => void claim()} disabled={busy}>
              <Hand className="size-3" /> 接管控制权
            </Button>
          </>
        ) : (
          <>
            <Lock className="size-3 shrink-0" />
            <span>{unlocked ? 'Agent 输入已解锁' : 'Agent 后台只读跟随'}</span>
            <Button variant="outline" size="sm" className="h-6 px-2 text-xs" aria-pressed={unlocked}
              onClick={() => useTerminalStore.getState().setAgentInputUnlocked(taskId, !unlocked)}>
              {unlocked ? '恢复只读' : '介入输入'}
            </Button>
          </>
        )}
      </div>
      {error && !ownsViewport && <p role="alert" className="text-destructive">{presentError(error).message}</p>}
    </div>
  );
}

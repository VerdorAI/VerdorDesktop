import { presentError } from '@/lib/presentError';
import { useState } from 'react';
import { Hand, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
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
  const { t } = useAppTranslation('rightSide');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (ownsViewport && !agent) return null;

  const claim = async () => {
    setBusy(true);
    setError('');
    try {
      const { cols, rows } = dimensions();
      const result = await useTerminalStore.getState().claimViewport(taskId, cols, rows);
      if (!result.ok) setError(result.message || t('terminal.viewportClaim.claimFailed'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('terminal.viewportClaim.claimFailed'));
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
            <span>
              {agent && !unlocked
                ? t('terminal.viewportClaim.agentReadOnly')
                : t('terminal.viewportClaim.readOnly')}
            </span>
            <Button variant="outline" size="sm" className="h-6 px-2 text-xs" onClick={() => void claim()} disabled={busy}>
              <Hand className="size-3" /> {t('terminal.viewportClaim.takeControl')}
            </Button>
          </>
        ) : (
          <>
            <Lock className="size-3 shrink-0" />
            <span>
              {unlocked
                ? t('terminal.viewportClaim.agentUnlocked')
                : t('terminal.viewportClaim.agentReadOnly')}
            </span>
            <Button variant="outline" size="sm" className="h-6 px-2 text-xs" aria-pressed={unlocked}
              onClick={() => useTerminalStore.getState().setAgentInputUnlocked(taskId, !unlocked)}>
              {unlocked
                ? t('terminal.viewportClaim.restoreReadOnly')
                : t('terminal.viewportClaim.interveneInput')}
            </Button>
          </>
        )}
      </div>
      {error && !ownsViewport && <p role="alert" className="text-destructive">{presentError(error).message}</p>}
    </div>
  );
}

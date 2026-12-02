import * as React from 'react';
import { StatusIndicator, type StatusKind } from '@/components/common';
import { HarnessBrandIcon } from '@/components/icons';
import { PetWidget } from '@/features/pet';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';

export interface StatusBarProps {
  /** Whether to dock a compact 0fps PetWidget on the right (default true). */
  showPet?: boolean;
  className?: string;
}

function mapStatus(status: 'disconnected' | 'connecting' | 'connected' | 'error'): StatusKind {
  if (status === 'connected') return 'connected';
  if (status === 'connecting') return 'connecting';
  if (status === 'error') return 'error';
  return 'idle';
}

/**
 * Low-noise optional bottom status bar: node epoch/transport, active Harness summary, and compact Pet dock.
 */
export const StatusBar: React.FC<StatusBarProps> = ({ showPet = true, className }) => {
  const connection = useConnectionStore((s) => s.connection);
  const session = useSessionStore((s) => s.view.session);

  const hs = connection.handshake;
  const activeHarness = React.useMemo(
    () => connection.harnesses.find((h) => h.kind === session?.harnessKind) ?? null,
    [connection.harnesses, session?.harnessKind],
  );

  const epochShort = hs?.daemonEpoch ? hs.daemonEpoch.slice(0, 8) : null;

  return (
    <footer
      data-slot="status-bar"
      className={cn(
        'contain-panel flex h-7 shrink-0 items-center justify-between gap-3 border-t border-border bg-sidebar/55 px-3 text-[11.5px] text-muted-foreground select-none',
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <StatusIndicator
          status={mapStatus(connection.status)}
          label={hs?.hostname || connection.transportLabel || '未连接'}
          className="text-[11.5px]"
        />
        {epochShort ? (
          <span className="hidden font-mono text-[11px] opacity-75 tabular sm:inline">
            epoch {epochShort}
          </span>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        {session?.harnessKind ? (
          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <HarnessBrandIcon kind={session.harnessKind} size={14} />
            <span className="hidden sm:inline">
              {activeHarness?.displayName || session.harnessKind.replace('HARNESS_KIND_', '')}
            </span>
          </span>
        ) : null}

        {showPet ? <PetWidget variant="compact" /> : null}
      </div>
    </footer>
  );
};
StatusBar.displayName = 'StatusBar';

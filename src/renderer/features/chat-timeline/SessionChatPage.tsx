import * as React from 'react';
import { ComposerBar, type ComposerBarProps } from '@/features/composer/index';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { ChatTimeline } from './ChatTimeline';

export interface SessionChatPageProps {
  /** Optional route sessionId (`/nodes/$nodeId/sessions/$sessionId`). */
  sessionId?: string;
  /** Optional workspace root override for `@mention` completion. */
  workspaceRoot?: string;
  /** Optional custom callback when clicking a DiffFlipCounter. */
  onOpenDiff?: (filePath?: string) => void;
  /** Optional custom callback when clicking the checkpoints button. */
  onOpenCheckpoints?: () => void;
  /** Forwarded props for `ComposerBar` when needed. */
  composerProps?: Partial<ComposerBarProps>;
  className?: string;
}

/**
 * Full session conversation stage for `/nodes/$nodeId/sessions/$sessionId`.
 * Composes the bubble-free `ChatTimeline` (with inline terminal `ApprovalDock`)
 * and the rounded `ComposerBar` PromptInput.
 */
export function SessionChatPage({
  sessionId,
  workspaceRoot,
  onOpenDiff,
  onOpenCheckpoints,
  composerProps,
  className,
}: SessionChatPageProps) {
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const selectSession = useSessionStore((s) => s.selectSession);
  const sessionWorkspaceRoot = useSessionStore(
    (s) => s.view.session?.effectiveCwd || s.view.session?.workspaceRoot || '',
  );
  const setWorkspaceRoot = useWorkspaceStore((s) => s.setWorkspaceRoot);

  // Sync route param `sessionId` into session store when navigated directly.
  React.useEffect(() => {
    if (!sessionId || sessionId === activeSessionId) return;
    void selectSession(sessionId);
  }, [sessionId, activeSessionId, selectSession]);

  // Keep workspaceStore aligned with active session's workspaceRoot for Inspector & @mention.
  const effectiveWorkspaceRoot = workspaceRoot || sessionWorkspaceRoot;
  React.useEffect(() => {
    if (!effectiveWorkspaceRoot) return;
    setWorkspaceRoot(effectiveWorkspaceRoot);
  }, [effectiveWorkspaceRoot, setWorkspaceRoot]);

  return (
    <section
      data-slot="session-chat-page"
      className={cn('flex h-full min-h-0 flex-1 flex-col', className)}
    >
      <ChatTimeline
        onOpenDiff={onOpenDiff}
        onOpenCheckpoints={onOpenCheckpoints}
      />

      <ComposerBar
        sessionId={sessionId ?? activeSessionId}
        workspaceRoot={effectiveWorkspaceRoot}
        {...composerProps}
      />
    </section>
  );
}

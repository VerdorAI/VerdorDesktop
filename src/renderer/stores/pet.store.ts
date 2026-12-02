import { create } from 'zustand';
import { getPlatformCapabilities, getZephyrClient } from '@/platform/runtime';
import { useConnectionStore } from './connection.store';
import { useSessionStore } from './session.store';

export type PetMood =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'running'
  | 'approval_needed'
  | 'error';

export type PetPlacement = 'docked' | 'overlay' | 'hidden';

export interface PetMoodSnapshotInput {
  readonly connectionStatus: 'disconnected' | 'connecting' | 'connected' | 'error';
  readonly connectionError: string | null;
  readonly hasActiveSession: boolean;
  readonly pendingApprovalCount: number;
  readonly turnStatus: string;
  readonly lastItemKind?: string;
  readonly hasRunningTool: boolean;
  readonly sessionError: string | null;
  readonly composerFocused?: boolean;
}

/**
 * Pure event-driven 6-state mood derivation for the Zephyr Pet (design/0006 §4).
 * Priority: approval_needed > error > thinking / running > listening > idle.
 */
export function derivePetMoodFromAppState(input: PetMoodSnapshotInput): PetMood {
  if (input.pendingApprovalCount > 0) {
    return 'approval_needed';
  }

  if (
    input.connectionStatus === 'error' ||
    Boolean(input.connectionError) ||
    input.turnStatus === 'TURN_STATUS_FAILED' ||
    Boolean(input.sessionError)
  ) {
    return 'error';
  }

  if (input.turnStatus === 'TURN_STATUS_RUNNING') {
    if (input.hasRunningTool) {
      return 'running';
    }
    if (input.lastItemKind === 'thinking') {
      return 'thinking';
    }
    if (input.lastItemKind === 'assistant') {
      return 'running';
    }
    return 'thinking';
  }

  if (input.composerFocused && input.connectionStatus === 'connected') {
    return 'listening';
  }

  return 'idle';
}

export interface PetStoreState {
  mood: PetMood;
  placement: PetPlacement;
  bubbleText: string | null;
  composerFocused: boolean;
  lastUpdatedUnixMs: number;

  setMood: (mood: PetMood, bubbleText?: string | null) => void;
  setPlacement: (placement: PetPlacement) => void;
  setBubbleText: (bubbleText: string | null) => void;
  setComposerFocused: (focused: boolean) => void;
  /** Event-driven synchronization reading connection.store & session.store (zero polling). */
  syncPetMoodFromAppState: () => PetMood;
  reset: () => void;
}

export const usePetStore = create<PetStoreState>((set, get) => ({
  mood: 'idle',
  placement: 'docked',
  bubbleText: null,
  composerFocused: false,
  lastUpdatedUnixMs: Date.now(),

  setMood: (mood, bubbleText) => {
    set((prev) => ({
      mood,
      bubbleText: bubbleText !== undefined ? bubbleText : prev.bubbleText,
      lastUpdatedUnixMs: Date.now(),
    }));
  },

  setPlacement: (requested) => {
    const caps = getPlatformCapabilities();
    const placement: PetPlacement =
      requested === 'overlay' && !caps.canFloatPetWindow ? 'docked' : requested;
    set({ placement });
    void getZephyrClient()
      .updatePreferences({ petPlacement: placement })
      .catch(() => {});
  },

  setBubbleText: (bubbleText) => {
    set({ bubbleText });
  },

  setComposerFocused: (composerFocused) => {
    if (get().composerFocused === composerFocused) return;
    set({ composerFocused });
    get().syncPetMoodFromAppState();
  },

  syncPetMoodFromAppState: () => {
    const conn = useConnectionStore.getState();
    const sess = useSessionStore.getState();

    const activeItems = sess.activeTurn?.items ?? sess.view.items;
    const lastItem = activeItems[activeItems.length - 1];
    const hasRunningTool = activeItems.some(
      (item) => item.kind === 'tool_call' && item.status === 'running',
    );

    const totalPendingApprovals =
      sess.view.pendingApprovals.length +
      Object.entries(sess.pendingApprovalBySession)
        .filter(([sid]) => sid !== sess.activeSessionId)
        .reduce((acc, [, count]) => acc + count, 0);

    const nextMood = derivePetMoodFromAppState({
      connectionStatus: conn.connection.status,
      connectionError: conn.connection.error,
      hasActiveSession: Boolean(sess.activeSessionId),
      pendingApprovalCount: totalPendingApprovals,
      turnStatus: sess.view.turnStatus,
      lastItemKind: lastItem?.kind,
      hasRunningTool,
      sessionError: sess.view.lastError,
      composerFocused: get().composerFocused,
    });

    const bubbleText =
      nextMood === 'approval_needed'
        ? `有 ${totalPendingApprovals} 项权限待审批`
        : nextMood === 'error'
          ? conn.connection.error || sess.view.lastError || '发生异常，请查看详情'
          : null;

    if (get().mood !== nextMood || get().bubbleText !== bubbleText) {
      set({
        mood: nextMood,
        bubbleText,
        lastUpdatedUnixMs: Date.now(),
      });
    }

    return nextMood;
  },

  reset: () => {
    set({
      mood: 'idle',
      placement: 'docked',
      bubbleText: null,
      composerFocused: false,
      lastUpdatedUnixMs: Date.now(),
    });
  },
}));

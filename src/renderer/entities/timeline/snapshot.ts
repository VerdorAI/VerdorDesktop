import type { GetSessionSnapshotResponse__Output } from '@shared/types/index';
import { classifyActivityStep } from './classifier';
import { applySessionFrame, compareSeq, flattenTurns, parseTimestamp } from './reducer';
import type {
  RepoContext,
  SessionViewState,
  TimelineItem,
  TimelineTurn,
  ToolCallTimelineItem,
} from './types';

function extractInitialRepoContext(
  snapshot: GetSessionSnapshotResponse__Output,
): RepoContext | null {
  const rawRoot = snapshot.session?.effectiveCwd || snapshot.session?.workspaceRoot || '';
  if (!rawRoot) return null;
  const normalized = rawRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  const segments = normalized.split('/').filter(Boolean);
  const repo = segments[segments.length - 1] || normalized;
  return {
    repo,
    ...(snapshot.session?.worktreeBranch ? { branch: snapshot.session.worktreeBranch } : {}),
    ...(snapshot.session?.worktreePath ? { worktreePath: snapshot.session.worktreePath } : {}),
  };
}

/**
 * Hydrates a structured `SessionViewState` from `GetSessionSnapshotResponse`,
 * physically separating frozen historical `committedTurns` from the live `activeTurn`.
 */
export function hydrateSessionSnapshot(
  snapshot: GetSessionSnapshotResponse__Output,
): SessionViewState {
  const flatItems: TimelineItem[] = [];
  const toolIndex = new Map<string, number>();
  let repoContext = extractInitialRepoContext(snapshot);

  for (const msg of snapshot.messages ?? []) {
    const ts = parseTimestamp(msg.createdUnixMs);
    const role = msg.role;
    const msgTurnId = msg.turnId || `snapshot-msg-${msg.messageId}`;

    for (let idx = 0; idx < (msg.blocks ?? []).length; idx++) {
      const block = msg.blocks[idx];
      if (!block) continue;

      if (block.block === 'text' && block.text) {
        flatItems.push({
          id: `${msg.messageId}-text-${idx}`,
          kind:
            role === 'MESSAGE_ROLE_USER'
              ? 'user'
              : role === 'MESSAGE_ROLE_SYSTEM'
                ? 'system'
                : 'assistant',
          turnId: msgTurnId,
          text: block.text.text,
          timestampUnixMs: ts,
        });
      } else if (block.block === 'thinking' && block.thinking) {
        flatItems.push({
          id: `${msg.messageId}-thinking-${idx}`,
          kind: 'thinking',
          turnId: msgTurnId,
          text: block.thinking.thinking,
          timestampUnixMs: ts,
        });
      } else if (block.block === 'toolUse' && block.toolUse) {
        const activity = classifyActivityStep(
          block.toolUse.toolName,
          block.toolUse.inputJson,
          '',
          repoContext,
        );
        const toolItem: ToolCallTimelineItem = {
          id: `tool-${block.toolUse.toolCallId}`,
          kind: 'tool_call',
          turnId: msgTurnId,
          toolCallId: block.toolUse.toolCallId,
          toolName: block.toolUse.toolName,
          inputJson: block.toolUse.inputJson,
          output: '',
          isError: false,
          status: 'running',
          timestampUnixMs: ts,
          activity,
          ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
          ...(activity.git ? { gitEvent: activity.git } : {}),
        };
        if (activity.git?.kind === 'git_switch_repo') {
          repoContext = {
            repo: activity.git.switchRepo.toRepo,
            branch: activity.git.switchRepo.toBranch,
            worktreePath: activity.git.switchRepo.worktreePath,
          };
        }
        toolIndex.set(block.toolUse.toolCallId, flatItems.length);
        flatItems.push(toolItem);
      } else if (block.block === 'toolResult' && block.toolResult) {
        const existingIdx = toolIndex.get(block.toolResult.toolCallId);
        if (existingIdx !== undefined) {
          const prev = flatItems[existingIdx] as ToolCallTimelineItem;
          const activity = classifyActivityStep(
            prev.toolName,
            prev.inputJson,
            block.toolResult.output,
            repoContext,
          );
          flatItems[existingIdx] = {
            ...prev,
            output: block.toolResult.output,
            isError: block.toolResult.isError,
            status: 'completed',
            activity,
            ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
            ...(activity.git ? { gitEvent: activity.git } : {}),
          };
        } else {
          const activity = classifyActivityStep(
            block.toolResult.toolName,
            '',
            block.toolResult.output,
            repoContext,
          );
          flatItems.push({
            id: `tool-res-${block.toolResult.toolCallId}-${idx}`,
            kind: 'tool_call',
            turnId: msgTurnId,
            toolCallId: block.toolResult.toolCallId,
            toolName: block.toolResult.toolName,
            inputJson: '',
            output: block.toolResult.output,
            isError: block.toolResult.isError,
            status: 'completed',
            timestampUnixMs: ts,
            activity,
            ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
            ...(activity.git ? { gitEvent: activity.git } : {}),
          });
        }
      }
    }
  }

  // Group hydrated items into immutable turns in chronological order.
  const turnOrder: string[] = [];
  const turnItemsMap = new Map<string, TimelineItem[]>();
  for (const item of flatItems) {
    const key = item.turnId || '__snapshot__';
    let list = turnItemsMap.get(key);
    if (!list) {
      list = [];
      turnItemsMap.set(key, list);
      turnOrder.push(key);
    }
    list.push(item);
  }

  const sessionActiveTurnId = snapshot.session?.activeTurnId ?? '';
  const turnStatus = snapshot.session?.turnStatus ?? 'TURN_STATUS_UNSPECIFIED';
  const isLiveRunning = turnStatus === 'TURN_STATUS_RUNNING' && Boolean(sessionActiveTurnId);

  const committedTurns: TimelineTurn[] = [];
  let activeTurn: TimelineTurn | null = null;

  for (const tId of turnOrder) {
    const tItems = turnItemsMap.get(tId) ?? [];
    const startedUnixMs = tItems[0]?.timestampUnixMs ?? Date.now();
    const lastTs = tItems[tItems.length - 1]?.timestampUnixMs ?? startedUnixMs;

    if (isLiveRunning && tId === sessionActiveTurnId) {
      activeTurn = {
        turnId: tId,
        status: 'running',
        items: tItems,
        startedUnixMs,
      };
    } else {
      committedTurns.push({
        turnId: tId,
        status: 'completed',
        items: tItems,
        startedUnixMs,
        settledUnixMs: lastTs,
      });
    }
  }

  let state: SessionViewState = {
    session: snapshot.session ?? null,
    latestSeq: snapshot.latestSeq || snapshot.session?.latestSeq || '0',
    committedTurns,
    activeTurn,
    items: flattenTurns(committedTurns, activeTurn),
    pendingApprovals: [...(snapshot.pendingApprovals ?? [])],
    activeTurnId: sessionActiveTurnId,
    turnStatus,
    capabilities: snapshot.session?.harnessCapabilities ?? null,
    lastError: null,
    sessionUsage: null,
    currentRepoContext: repoContext,
  };

  // Replay recentEvents in sorted seq order when no persisted messages exist yet.
  if (flatItems.length === 0 && snapshot.recentEvents && snapshot.recentEvents.length > 0) {
    const sortedEvents = [...snapshot.recentEvents].sort((a, b) =>
      compareSeq(a.seq || '0', b.seq || '0'),
    );
    for (const frame of sortedEvents) {
      state = applySessionFrame(state, frame, true);
    }
  }

  return state;
}

export { compareSeq, flattenTurns };

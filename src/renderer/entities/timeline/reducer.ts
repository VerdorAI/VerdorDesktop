import type { SessionServerFrame__Output } from '@shared/types/index';
import { classifyActivityStep } from './classifier';
import type {
  ApprovalResolvedBannerItem,
  RepoContext,
  SessionUsageSummary,
  SessionViewState,
  TimelineItem,
  TimelineTurn,
  TimelineTurnStatus,
  ToolCallTimelineItem,
} from './types';

export function parseTimestamp(raw: string | number | undefined): number {
  const num = typeof raw === 'number' ? raw : Number.parseInt(raw || '0', 10);
  return Number.isFinite(num) && num > 0 ? num : Date.now();
}

export function compareSeq(a: string, b: string): number {
  let ba = 0n;
  let bb = 0n;
  try {
    ba = BigInt(a || '0');
  } catch {
    ba = 0n;
  }
  try {
    bb = BigInt(b || '0');
  } catch {
    bb = 0n;
  }
  if (ba < bb) return -1;
  if (ba > bb) return 1;
  return 0;
}

export function flattenTurns(
  committedTurns: readonly TimelineTurn[],
  activeTurn: TimelineTurn | null,
): TimelineItem[] {
  const result: TimelineItem[] = [];
  for (const turn of committedTurns) {
    for (const item of turn.items) {
      result.push(item);
    }
  }
  if (activeTurn) {
    for (const item of activeTurn.items) {
      result.push(item);
    }
  }
  return result;
}

function mapProtoTurnStatus(status: string | undefined): TimelineTurnStatus {
  switch (status) {
    case 'TURN_STATUS_RUNNING':
      return 'running';
    case 'TURN_STATUS_ABORTED':
      return 'aborted';
    case 'TURN_STATUS_FAILED':
      return 'failed';
    default:
      return 'completed';
  }
}

function deriveNextRepoContext(
  prev: RepoContext | null,
  toolItem: ToolCallTimelineItem,
): RepoContext | null {
  const git = toolItem.gitEvent;
  if (!git) return prev;
  if (git.kind === 'git_switch_repo') {
    return {
      repo: git.switchRepo.toRepo,
      ...(git.switchRepo.toBranch ? { branch: git.switchRepo.toBranch } : {}),
      ...(git.switchRepo.worktreePath ? { worktreePath: git.switchRepo.worktreePath } : {}),
    };
  }
  if (git.kind === 'git_commit' && (git.commit.repo || git.commit.branch)) {
    return {
      repo: git.commit.repo || prev?.repo || '',
      branch: git.commit.branch || prev?.branch,
      worktreePath: prev?.worktreePath,
    };
  }
  return prev;
}

function buildUsage(
  raw:
    | {
        inputTokens?: string;
        outputTokens?: string;
        cacheReadTokens?: string;
        cacheWriteTokens?: string;
        costUsd?: number;
      }
    | null
    | undefined,
): SessionUsageSummary | null {
  if (!raw) return null;
  return {
    inputTokens: Number.parseInt(raw.inputTokens || '0', 10) || 0,
    outputTokens: Number.parseInt(raw.outputTokens || '0', 10) || 0,
    cacheReadTokens: Number.parseInt(raw.cacheReadTokens || '0', 10) || 0,
    cacheWriteTokens: Number.parseInt(raw.cacheWriteTokens || '0', 10) || 0,
    costUsd: raw.costUsd || 0,
  };
}

/**
 * Ensures an activeTurn exists for `turnId`.
 * If `prev.activeTurn` already matches `turnId`, `prev.committedTurns` is returned
 * by exact reference (`===`) without allocation.
 */
function ensureActiveTurn(
  prev: SessionViewState,
  turnId: string,
  ts: number,
): { committedTurns: readonly TimelineTurn[]; activeTurn: TimelineTurn } {
  const resolvedTurnId = turnId || prev.activeTurn?.turnId || `turn-${ts}`;
  if (prev.activeTurn && prev.activeTurn.turnId === resolvedTurnId) {
    return {
      committedTurns: prev.committedTurns,
      activeTurn: prev.activeTurn,
    };
  }

  // Previous active turn belongs to an older turnId — freeze it into committedTurns.
  const nextCommitted = prev.activeTurn
    ? [
        ...prev.committedTurns,
        {
          ...prev.activeTurn,
          status:
            prev.activeTurn.status === 'running'
              ? ('completed' as const)
              : prev.activeTurn.status,
          settledUnixMs: prev.activeTurn.settledUnixMs ?? ts,
        },
      ]
    : prev.committedTurns;

  return {
    committedTurns: nextCommitted,
    activeTurn: {
      turnId: resolvedTurnId,
      status: 'running',
      items: [],
      startedUnixMs: ts,
    },
  };
}

function withUpdatedActiveTurn(
  prev: SessionViewState,
  committedTurns: readonly TimelineTurn[],
  activeTurn: TimelineTurn | null,
  extra: Partial<SessionViewState>,
): SessionViewState {
  return {
    ...prev,
    ...extra,
    committedTurns,
    activeTurn,
    items: flattenTurns(committedTurns, activeTurn),
  };
}

function hasResolvedApproval(state: SessionViewState, approvalId: string): boolean {
  if (
    state.activeTurn?.items.some(
      (item) => item.kind === 'approval_resolved' && item.approvalId === approvalId,
    )
  ) {
    return true;
  }
  for (let i = state.committedTurns.length - 1; i >= 0; i--) {
    const turn = state.committedTurns[i];
    if (
      turn.items.some(
        (item) => item.kind === 'approval_resolved' && item.approvalId === approvalId,
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Pure reducer applying a live `SessionServerFrame` to `SessionViewState`.
 * Guarantees:
 * 1. Strict monotonic `seq` deduplication (control frames with seq=0 allowed).
 * 2. `committedTurns` reference identity is strictly preserved during active turn streaming.
 * 3. First-Decision-Wins convergence on `approvalResolved`.
 * 4. Automatic activity verb, streaming `diffStats`, and Git event classification.
 */
export function applySessionFrame(
  prev: SessionViewState,
  frame: SessionServerFrame__Output,
  allowReplay = false,
): SessionViewState {
  if (prev.session && frame.sessionId && frame.sessionId !== prev.session.sessionId) {
    return prev;
  }

  const seq = frame.seq || '0';
  if (!allowReplay && seq !== '0' && compareSeq(seq, prev.latestSeq) <= 0) {
    if (
      frame.event !== 'watchAttached' &&
      frame.event !== 'heartbeat' &&
      frame.event !== 'streamGap'
    ) {
      return prev;
    }
  }

  const nextLatestSeq = compareSeq(seq, prev.latestSeq) > 0 ? seq : prev.latestSeq;
  const ts = parseTimestamp(frame.timestampUnixMs);
  const turnId = frame.turnId || prev.activeTurnId || prev.activeTurn?.turnId || '';

  switch (frame.event) {
    case 'watchAttached': {
      const ev = frame.watchAttached;
      if (!ev) return prev;
      return {
        ...prev,
        latestSeq:
          compareSeq(ev.latestSeq || '0', nextLatestSeq) > 0 ? ev.latestSeq : nextLatestSeq,
        activeTurnId: ev.activeTurnId || prev.activeTurnId,
        turnStatus: ev.turnStatus || prev.turnStatus,
        capabilities: ev.harnessCapabilities ?? prev.capabilities,
        pendingApprovals: [...(ev.pendingApprovals ?? [])],
      };
    }

    case 'heartbeat':
    case 'streamGap':
      return { ...prev, latestSeq: nextLatestSeq };

    case 'userTurnCommitted': {
      const ev = frame.userTurnCommitted;
      if (!ev) return prev;
      const targetTurnId = frame.turnId || `turn-${seq}`;
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, targetTurnId, ts);
      const nextActive: TimelineTurn = {
        ...activeTurn,
        status: 'running',
        items: [
          ...activeTurn.items,
          {
            id: ev.messageId || `user-${seq}`,
            kind: 'user',
            turnId: targetTurnId,
            text: ev.prompt,
            clientId: ev.clientId,
            mentions: ev.mentions,
            timestampUnixMs: ts,
          },
        ],
      };
      return withUpdatedActiveTurn(prev, committedTurns, nextActive, {
        latestSeq: nextLatestSeq,
        activeTurnId: targetTurnId,
        turnStatus: 'TURN_STATUS_RUNNING',
        lastError: null,
      });
    }

    case 'steerCommitted': {
      const ev = frame.steerCommitted;
      if (!ev) return prev;
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
      const nextActive: TimelineTurn = {
        ...activeTurn,
        items: [
          ...activeTurn.items,
          {
            id: `steer-${seq}`,
            kind: 'steer',
            turnId: activeTurn.turnId,
            text: ev.text,
            clientId: ev.clientId,
            timestampUnixMs: ts,
          },
        ],
      };
      return withUpdatedActiveTurn(prev, committedTurns, nextActive, {
        latestSeq: nextLatestSeq,
      });
    }

    case 'followUpCommitted': {
      const ev = frame.followUpCommitted;
      if (!ev) return prev;
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
      const nextActive: TimelineTurn = {
        ...activeTurn,
        items: [
          ...activeTurn.items,
          {
            id: `followup-${seq}`,
            kind: 'follow_up',
            turnId: activeTurn.turnId,
            text: ev.text,
            clientId: ev.clientId,
            timestampUnixMs: ts,
          },
        ],
      };
      return withUpdatedActiveTurn(prev, committedTurns, nextActive, {
        latestSeq: nextLatestSeq,
      });
    }

    case 'turnAborted': {
      const ev = frame.turnAborted;
      if (!ev) return prev;
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
      const abortedTurn: TimelineTurn = {
        ...activeTurn,
        status: 'aborted',
        settledUnixMs: ts,
        items: [
          ...activeTurn.items,
          {
            id: `aborted-${seq}`,
            kind: 'system',
            turnId: activeTurn.turnId,
            text: `轮次已中断${ev.reason ? ` (${ev.reason})` : ''}`,
            clientId: ev.clientId,
            timestampUnixMs: ts,
          },
        ],
      };
      return withUpdatedActiveTurn(prev, [...committedTurns, abortedTurn], null, {
        latestSeq: nextLatestSeq,
        activeTurnId: '',
        turnStatus: 'TURN_STATUS_ABORTED',
      });
    }

    case 'thinkingDelta': {
      const ev = frame.thinkingDelta;
      if (!ev) return prev;
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
      const nextItems = [...activeTurn.items];
      const itemId = `thinking-${activeTurn.turnId}-${ev.itemId || 'default'}`;
      const last = nextItems[nextItems.length - 1];
      if (last && last.kind === 'thinking' && last.id === itemId) {
        nextItems[nextItems.length - 1] = { ...last, text: last.text + ev.delta };
      } else {
        nextItems.push({
          id: itemId,
          kind: 'thinking',
          turnId: activeTurn.turnId,
          text: ev.delta,
          timestampUnixMs: ts,
        });
      }
      return withUpdatedActiveTurn(
        prev,
        committedTurns,
        { ...activeTurn, items: nextItems },
        { latestSeq: nextLatestSeq },
      );
    }

    case 'textDelta': {
      const ev = frame.textDelta;
      if (!ev) return prev;
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
      const nextItems = [...activeTurn.items];
      const itemId = `assistant-${activeTurn.turnId}-${ev.itemId || 'default'}`;
      const last = nextItems[nextItems.length - 1];
      if (last && last.kind === 'assistant' && last.id === itemId) {
        nextItems[nextItems.length - 1] = { ...last, text: last.text + ev.delta };
      } else {
        nextItems.push({
          id: itemId,
          kind: 'assistant',
          turnId: activeTurn.turnId,
          text: ev.delta,
          timestampUnixMs: ts,
        });
      }
      return withUpdatedActiveTurn(
        prev,
        committedTurns,
        { ...activeTurn, items: nextItems },
        { latestSeq: nextLatestSeq },
      );
    }

    case 'toolCallStarted': {
      const ev = frame.toolCallStarted;
      if (!ev) return prev;
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
      const nextItems = [...activeTurn.items];
      const existingIdx = nextItems.findIndex(
        (item) => item.kind === 'tool_call' && item.toolCallId === ev.toolCallId,
      );
      const activity = classifyActivityStep(
        ev.toolName,
        ev.inputJson,
        '',
        prev.currentRepoContext,
      );
      const nextTool: ToolCallTimelineItem = {
        id: `tool-${ev.toolCallId}`,
        kind: 'tool_call',
        turnId: activeTurn.turnId,
        toolCallId: ev.toolCallId,
        toolName: ev.toolName,
        inputJson: ev.inputJson,
        output: '',
        isError: false,
        status: 'running',
        timestampUnixMs: ts,
        activity,
        ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
        ...(activity.git ? { gitEvent: activity.git } : {}),
      };
      if (existingIdx >= 0) {
        nextItems[existingIdx] = nextTool;
      } else {
        nextItems.push(nextTool);
      }
      return withUpdatedActiveTurn(
        prev,
        committedTurns,
        { ...activeTurn, items: nextItems },
        {
          latestSeq: nextLatestSeq,
          currentRepoContext: deriveNextRepoContext(prev.currentRepoContext, nextTool),
        },
      );
    }

    case 'toolCallDelta': {
      const ev = frame.toolCallDelta;
      if (!ev) return prev;
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
      const nextItems = [...activeTurn.items];
      const existingIdx = nextItems.findIndex(
        (item) => item.kind === 'tool_call' && item.toolCallId === ev.toolCallId,
      );
      let updatedTool: ToolCallTimelineItem;
      if (existingIdx >= 0) {
        const cur = nextItems[existingIdx] as ToolCallTimelineItem;
        const nextOutput = cur.output + ev.outputDelta;
        const activity = classifyActivityStep(
          cur.toolName,
          cur.inputJson,
          nextOutput,
          prev.currentRepoContext,
        );
        updatedTool = {
          ...cur,
          output: nextOutput,
          activity,
          ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
          ...(activity.git ? { gitEvent: activity.git } : {}),
        };
        nextItems[existingIdx] = updatedTool;
      } else {
        const activity = classifyActivityStep(
          ev.toolName,
          '',
          ev.outputDelta,
          prev.currentRepoContext,
        );
        updatedTool = {
          id: `tool-${ev.toolCallId}`,
          kind: 'tool_call',
          turnId: activeTurn.turnId,
          toolCallId: ev.toolCallId,
          toolName: ev.toolName,
          inputJson: '',
          output: ev.outputDelta,
          isError: ev.isStderr,
          status: 'running',
          timestampUnixMs: ts,
          activity,
          ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
          ...(activity.git ? { gitEvent: activity.git } : {}),
        };
        nextItems.push(updatedTool);
      }
      return withUpdatedActiveTurn(
        prev,
        committedTurns,
        { ...activeTurn, items: nextItems },
        {
          latestSeq: nextLatestSeq,
          currentRepoContext: deriveNextRepoContext(prev.currentRepoContext, updatedTool),
        },
      );
    }

    case 'toolCallCompleted': {
      const ev = frame.toolCallCompleted;
      if (!ev) return prev;
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
      const nextItems = [...activeTurn.items];
      const existingIdx = nextItems.findIndex(
        (item) => item.kind === 'tool_call' && item.toolCallId === ev.toolCallId,
      );
      const durationMs = Number.parseInt(ev.durationMs || '0', 10) || undefined;
      let updatedTool: ToolCallTimelineItem;
      if (existingIdx >= 0) {
        const cur = nextItems[existingIdx] as ToolCallTimelineItem;
        const nextOutput = ev.output || cur.output;
        const activity = classifyActivityStep(
          cur.toolName,
          cur.inputJson,
          nextOutput,
          prev.currentRepoContext,
        );
        updatedTool = {
          ...cur,
          output: nextOutput,
          isError: ev.isError,
          status: 'completed',
          durationMs,
          activity,
          ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
          ...(activity.git ? { gitEvent: activity.git } : {}),
        };
        nextItems[existingIdx] = updatedTool;
      } else {
        const activity = classifyActivityStep(
          ev.toolName,
          '',
          ev.output,
          prev.currentRepoContext,
        );
        updatedTool = {
          id: `tool-${ev.toolCallId}`,
          kind: 'tool_call',
          turnId: activeTurn.turnId,
          toolCallId: ev.toolCallId,
          toolName: ev.toolName,
          inputJson: '',
          output: ev.output,
          isError: ev.isError,
          status: 'completed',
          durationMs,
          timestampUnixMs: ts,
          activity,
          ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
          ...(activity.git ? { gitEvent: activity.git } : {}),
        };
        nextItems.push(updatedTool);
      }
      return withUpdatedActiveTurn(
        prev,
        committedTurns,
        { ...activeTurn, items: nextItems },
        {
          latestSeq: nextLatestSeq,
          currentRepoContext: deriveNextRepoContext(prev.currentRepoContext, updatedTool),
        },
      );
    }

    case 'approvalRequested': {
      const approval = frame.approvalRequested?.approval;
      if (!approval) return prev;
      if (hasResolvedApproval(prev, approval.approvalId)) {
        return { ...prev, latestSeq: nextLatestSeq };
      }
      const exists = prev.pendingApprovals.some(
        (item) => item.approvalId === approval.approvalId,
      );
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        pendingApprovals: exists
          ? prev.pendingApprovals
          : [...prev.pendingApprovals, approval],
      };
    }

    case 'approvalResolved': {
      const ev = frame.approvalResolved;
      if (!ev) return prev;
      const remaining = prev.pendingApprovals.filter(
        (item) => item.approvalId !== ev.approvalId,
      );
      // First-Decision-Wins: if already resolved earlier, stay idempotent without duplicating banner.
      if (hasResolvedApproval(prev, ev.approvalId)) {
        return {
          ...prev,
          latestSeq: nextLatestSeq,
          pendingApprovals: remaining,
        };
      }
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
      const banner: ApprovalResolvedBannerItem = {
        id: `approval-res-${ev.approvalId}-${seq}`,
        kind: 'approval_resolved',
        turnId: activeTurn.turnId,
        approvalId: ev.approvalId,
        toolCallId: ev.toolCallId,
        decision: ev.decision,
        resolvedByClientId: ev.resolvedByClientId,
        reason: ev.reason,
        timestampUnixMs: ts,
      };
      return withUpdatedActiveTurn(
        prev,
        committedTurns,
        { ...activeTurn, items: [...activeTurn.items, banner] },
        {
          latestSeq: nextLatestSeq,
          pendingApprovals: remaining,
        },
      );
    }

    case 'usageUpdated': {
      const total = frame.usageUpdated?.sessionTotal ?? frame.usageUpdated?.turnUsage;
      if (!total) return { ...prev, latestSeq: nextLatestSeq };
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        sessionUsage: buildUsage(total),
      };
    }

    case 'turnSettled': {
      const ev = frame.turnSettled;
      if (!ev) return prev;
      const nextSession = prev.session
        ? {
            ...prev.session,
            turnStatus: ev.status,
            undoCount: ev.undoCount,
            activeTurnId: '',
          }
        : null;

      let committedTurns = prev.committedTurns;
      if (prev.activeTurn) {
        const settledTurn: TimelineTurn = {
          ...prev.activeTurn,
          status: mapProtoTurnStatus(ev.status),
          settledUnixMs: ts,
        };
        committedTurns = [...prev.committedTurns, settledTurn];
      }

      return withUpdatedActiveTurn(prev, committedTurns, null, {
        latestSeq: nextLatestSeq,
        session: nextSession,
        activeTurnId: '',
        turnStatus: ev.status,
        lastError: ev.errorMessage || null,
        sessionUsage: buildUsage(ev.turnUsage) ?? prev.sessionUsage,
      });
    }

    case 'slashCommandOutput': {
      const ev = frame.slashCommandOutput;
      if (!ev) return prev;
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
      return withUpdatedActiveTurn(
        prev,
        committedTurns,
        {
          ...activeTurn,
          items: [
            ...activeTurn.items,
            {
              id: `slash-${seq}`,
              kind: 'slash',
              turnId: activeTurn.turnId,
              command: ev.command,
              text: ev.output,
              isError: ev.isError,
              timestampUnixMs: ts,
            },
          ],
        },
        { latestSeq: nextLatestSeq },
      );
    }

    case 'systemNotice': {
      const ev = frame.systemNotice;
      if (!ev) return prev;
      const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
      return withUpdatedActiveTurn(
        prev,
        committedTurns,
        {
          ...activeTurn,
          items: [
            ...activeTurn.items,
            {
              id: `notice-${seq}`,
              kind: 'system',
              turnId: activeTurn.turnId,
              text: `[${ev.level || 'info'}] ${ev.message}`,
              isError: ev.level === 'error',
              timestampUnixMs: ts,
            },
          ],
        },
        { latestSeq: nextLatestSeq },
      );
    }

    default:
      // Safely ignore unknown future oneof branches (design/0001 evolution rule)
      return { ...prev, latestSeq: nextLatestSeq };
  }
}

/**
 * Applies a batch of frames sequentially in a single immutable transition.
 */
export function applySessionFrames(
  prev: SessionViewState,
  frames: readonly SessionServerFrame__Output[],
  allowReplay = false,
): SessionViewState {
  let state = prev;
  for (const frame of frames) {
    state = applySessionFrame(state, frame, allowReplay);
  }
  return state;
}

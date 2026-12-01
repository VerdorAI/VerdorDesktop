import type {
  ApprovalDecisionKind,
  GetSessionSnapshotResponse__Output,
  HarnessCapabilities__Output,
  PendingApproval__Output,
  SessionServerFrame__Output,
  SessionSummary__Output,
} from '../shared/types';

export interface ToolCallTimelineItem {
  id: string;
  kind: 'tool_call';
  turnId: string;
  toolCallId: string;
  toolName: string;
  inputJson: string;
  output: string;
  isError: boolean;
  status: 'running' | 'completed';
  durationMs?: number;
  timestampUnixMs: number;
}

export interface MessageTimelineItem {
  id: string;
  kind: 'user' | 'assistant' | 'thinking' | 'steer' | 'follow_up' | 'system' | 'slash';
  turnId: string;
  text: string;
  clientId?: string;
  mentions?: string[];
  isError?: boolean;
  command?: string;
  timestampUnixMs: number;
}

export interface ApprovalResolvedBannerItem {
  id: string;
  kind: 'approval_resolved';
  turnId: string;
  approvalId: string;
  toolCallId: string;
  decision: ApprovalDecisionKind | string;
  resolvedByClientId: string;
  reason?: string;
  timestampUnixMs: number;
}

export type TimelineItem =
  | MessageTimelineItem
  | ToolCallTimelineItem
  | ApprovalResolvedBannerItem;

export interface SessionViewState {
  session: SessionSummary__Output | null;
  latestSeq: string;
  items: TimelineItem[];
  pendingApprovals: PendingApproval__Output[];
  activeTurnId: string;
  turnStatus: string;
  capabilities: HarnessCapabilities__Output | null;
  lastError: string | null;
  sessionUsage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    costUsd: number;
  } | null;
}

export function createEmptySessionViewState(): SessionViewState {
  return {
    session: null,
    latestSeq: '0',
    items: [],
    pendingApprovals: [],
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_UNSPECIFIED',
    capabilities: null,
    lastError: null,
    sessionUsage: null,
  };
}

function parseTimestamp(raw: string | number | undefined): number {
  const num = typeof raw === 'number' ? raw : Number.parseInt(raw || '0', 10);
  return Number.isFinite(num) && num > 0 ? num : Date.now();
}

function compareSeq(a: string, b: string): number {
  const ba = BigInt(a || '0');
  const bb = BigInt(b || '0');
  if (ba < bb) return -1;
  if (ba > bb) return 1;
  return 0;
}

/**
 * Hydrates a SessionViewState from `GetSessionSnapshotResponse`.
 */
export function hydrateSessionSnapshot(
  snapshot: GetSessionSnapshotResponse__Output,
): SessionViewState {
  const items: TimelineItem[] = [];
  const toolIndex = new Map<string, number>();

  for (const msg of snapshot.messages ?? []) {
    const ts = parseTimestamp(msg.createdUnixMs);
    const role = msg.role;

    for (let idx = 0; idx < (msg.blocks ?? []).length; idx++) {
      const block = msg.blocks[idx];
      if (!block) continue;

      if (block.block === 'text' && block.text) {
        items.push({
          id: `${msg.messageId}-text-${idx}`,
          kind:
            role === 'MESSAGE_ROLE_USER'
              ? 'user'
              : role === 'MESSAGE_ROLE_SYSTEM'
                ? 'system'
                : 'assistant',
          turnId: msg.turnId,
          text: block.text.text,
          timestampUnixMs: ts,
        });
      } else if (block.block === 'thinking' && block.thinking) {
        items.push({
          id: `${msg.messageId}-thinking-${idx}`,
          kind: 'thinking',
          turnId: msg.turnId,
          text: block.thinking.thinking,
          timestampUnixMs: ts,
        });
      } else if (block.block === 'toolUse' && block.toolUse) {
        const toolItem: ToolCallTimelineItem = {
          id: `tool-${block.toolUse.toolCallId}`,
          kind: 'tool_call',
          turnId: msg.turnId,
          toolCallId: block.toolUse.toolCallId,
          toolName: block.toolUse.toolName,
          inputJson: block.toolUse.inputJson,
          output: '',
          isError: false,
          status: 'running',
          timestampUnixMs: ts,
        };
        toolIndex.set(block.toolUse.toolCallId, items.length);
        items.push(toolItem);
      } else if (block.block === 'toolResult' && block.toolResult) {
        const existingIdx = toolIndex.get(block.toolResult.toolCallId);
        if (existingIdx !== undefined) {
          const prev = items[existingIdx] as ToolCallTimelineItem;
          items[existingIdx] = {
            ...prev,
            output: block.toolResult.output,
            isError: block.toolResult.isError,
            status: 'completed',
          };
        } else {
          items.push({
            id: `tool-res-${block.toolResult.toolCallId}-${idx}`,
            kind: 'tool_call',
            turnId: msg.turnId,
            toolCallId: block.toolResult.toolCallId,
            toolName: block.toolResult.toolName,
            inputJson: '',
            output: block.toolResult.output,
            isError: block.toolResult.isError,
            status: 'completed',
            timestampUnixMs: ts,
          });
        }
      }
    }
  }

  let state: SessionViewState = {
    session: snapshot.session ?? null,
    latestSeq: snapshot.latestSeq || snapshot.session?.latestSeq || '0',
    items,
    pendingApprovals: [...(snapshot.pendingApprovals ?? [])],
    activeTurnId: snapshot.session?.activeTurnId ?? '',
    turnStatus: snapshot.session?.turnStatus ?? 'TURN_STATUS_UNSPECIFIED',
    capabilities: snapshot.session?.harnessCapabilities ?? null,
    lastError: null,
    sessionUsage: null,
  };

  // Apply any recent events newer than persisted messages if no stored messages exist yet
  if (items.length === 0 && snapshot.recentEvents && snapshot.recentEvents.length > 0) {
    for (const frame of snapshot.recentEvents) {
      state = applySessionFrame(state, frame, true);
    }
  }

  return state;
}

/**
 * Pure reducer applying a live `SessionServerFrame` to SessionViewState.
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
    // Allow control frames (watchAttached / heartbeat / streamGap) which carry seq=0
    if (
      frame.event !== 'watchAttached' &&
      frame.event !== 'heartbeat' &&
      frame.event !== 'streamGap'
    ) {
      return prev;
    }
  }

  const nextLatestSeq =
    compareSeq(seq, prev.latestSeq) > 0 ? seq : prev.latestSeq;
  const ts = parseTimestamp(frame.timestampUnixMs);
  const turnId = frame.turnId || prev.activeTurnId;

  switch (frame.event) {
    case 'watchAttached': {
      const ev = frame.watchAttached;
      if (!ev) return prev;
      return {
        ...prev,
        latestSeq: compareSeq(ev.latestSeq || '0', nextLatestSeq) > 0 ? ev.latestSeq : nextLatestSeq,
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
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        activeTurnId: turnId,
        turnStatus: 'TURN_STATUS_RUNNING',
        lastError: null,
        items: [
          ...prev.items,
          {
            id: ev.messageId || `user-${seq}`,
            kind: 'user',
            turnId,
            text: ev.prompt,
            clientId: ev.clientId,
            mentions: ev.mentions,
            timestampUnixMs: ts,
          },
        ],
      };
    }

    case 'steerCommitted': {
      const ev = frame.steerCommitted;
      if (!ev) return prev;
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        items: [
          ...prev.items,
          {
            id: `steer-${seq}`,
            kind: 'steer',
            turnId,
            text: ev.text,
            clientId: ev.clientId,
            timestampUnixMs: ts,
          },
        ],
      };
    }

    case 'followUpCommitted': {
      const ev = frame.followUpCommitted;
      if (!ev) return prev;
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        items: [
          ...prev.items,
          {
            id: `followup-${seq}`,
            kind: 'follow_up',
            turnId,
            text: ev.text,
            clientId: ev.clientId,
            timestampUnixMs: ts,
          },
        ],
      };
    }

    case 'turnAborted': {
      const ev = frame.turnAborted;
      if (!ev) return prev;
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        turnStatus: 'TURN_STATUS_ABORTED',
        items: [
          ...prev.items,
          {
            id: `aborted-${seq}`,
            kind: 'system',
            turnId,
            text: `轮次已中断${ev.reason ? ` (${ev.reason})` : ''}`,
            clientId: ev.clientId,
            timestampUnixMs: ts,
          },
        ],
      };
    }

    case 'thinkingDelta': {
      const ev = frame.thinkingDelta;
      if (!ev) return prev;
      const items = [...prev.items];
      const itemId = `thinking-${turnId}-${ev.itemId || 'default'}`;
      const last = items[items.length - 1];
      if (last && last.kind === 'thinking' && last.id === itemId) {
        items[items.length - 1] = { ...last, text: last.text + ev.delta };
      } else {
        items.push({
          id: itemId,
          kind: 'thinking',
          turnId,
          text: ev.delta,
          timestampUnixMs: ts,
        });
      }
      return { ...prev, latestSeq: nextLatestSeq, items };
    }

    case 'textDelta': {
      const ev = frame.textDelta;
      if (!ev) return prev;
      const items = [...prev.items];
      const itemId = `assistant-${turnId}-${ev.itemId || 'default'}`;
      const last = items[items.length - 1];
      if (last && last.kind === 'assistant' && last.id === itemId) {
        items[items.length - 1] = { ...last, text: last.text + ev.delta };
      } else {
        items.push({
          id: itemId,
          kind: 'assistant',
          turnId,
          text: ev.delta,
          timestampUnixMs: ts,
        });
      }
      return { ...prev, latestSeq: nextLatestSeq, items };
    }

    case 'toolCallStarted': {
      const ev = frame.toolCallStarted;
      if (!ev) return prev;
      const items = [...prev.items];
      const existingIdx = items.findIndex(
        (item) => item.kind === 'tool_call' && item.toolCallId === ev.toolCallId,
      );
      const nextTool: ToolCallTimelineItem = {
        id: `tool-${ev.toolCallId}`,
        kind: 'tool_call',
        turnId,
        toolCallId: ev.toolCallId,
        toolName: ev.toolName,
        inputJson: ev.inputJson,
        output: '',
        isError: false,
        status: 'running',
        timestampUnixMs: ts,
      };
      if (existingIdx >= 0) {
        items[existingIdx] = nextTool;
      } else {
        items.push(nextTool);
      }
      return { ...prev, latestSeq: nextLatestSeq, items };
    }

    case 'toolCallDelta': {
      const ev = frame.toolCallDelta;
      if (!ev) return prev;
      const items = [...prev.items];
      const existingIdx = items.findIndex(
        (item) => item.kind === 'tool_call' && item.toolCallId === ev.toolCallId,
      );
      if (existingIdx >= 0) {
        const cur = items[existingIdx] as ToolCallTimelineItem;
        items[existingIdx] = {
          ...cur,
          output: cur.output + ev.outputDelta,
        };
      } else {
        items.push({
          id: `tool-${ev.toolCallId}`,
          kind: 'tool_call',
          turnId,
          toolCallId: ev.toolCallId,
          toolName: ev.toolName,
          inputJson: '',
          output: ev.outputDelta,
          isError: ev.isStderr,
          status: 'running',
          timestampUnixMs: ts,
        });
      }
      return { ...prev, latestSeq: nextLatestSeq, items };
    }

    case 'toolCallCompleted': {
      const ev = frame.toolCallCompleted;
      if (!ev) return prev;
      const items = [...prev.items];
      const existingIdx = items.findIndex(
        (item) => item.kind === 'tool_call' && item.toolCallId === ev.toolCallId,
      );
      const durationMs = Number.parseInt(ev.durationMs || '0', 10) || undefined;
      if (existingIdx >= 0) {
        const cur = items[existingIdx] as ToolCallTimelineItem;
        items[existingIdx] = {
          ...cur,
          output: ev.output || cur.output,
          isError: ev.isError,
          status: 'completed',
          durationMs,
        };
      } else {
        items.push({
          id: `tool-${ev.toolCallId}`,
          kind: 'tool_call',
          turnId,
          toolCallId: ev.toolCallId,
          toolName: ev.toolName,
          inputJson: '',
          output: ev.output,
          isError: ev.isError,
          status: 'completed',
          durationMs,
          timestampUnixMs: ts,
        });
      }
      return { ...prev, latestSeq: nextLatestSeq, items };
    }

    case 'approvalRequested': {
      const approval = frame.approvalRequested?.approval;
      if (!approval) return prev;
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
      // Immediately remove resolved approval card across all clients
      const remaining = prev.pendingApprovals.filter(
        (item) => item.approvalId !== ev.approvalId,
      );
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        pendingApprovals: remaining,
        items: [
          ...prev.items,
          {
            id: `approval-res-${ev.approvalId}-${seq}`,
            kind: 'approval_resolved',
            turnId,
            approvalId: ev.approvalId,
            toolCallId: ev.toolCallId,
            decision: ev.decision,
            resolvedByClientId: ev.resolvedByClientId,
            reason: ev.reason,
            timestampUnixMs: ts,
          },
        ],
      };
    }

    case 'usageUpdated': {
      const total = frame.usageUpdated?.sessionTotal ?? frame.usageUpdated?.turnUsage;
      if (!total) return { ...prev, latestSeq: nextLatestSeq };
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        sessionUsage: {
          inputTokens: Number.parseInt(total.inputTokens || '0', 10) || 0,
          outputTokens: Number.parseInt(total.outputTokens || '0', 10) || 0,
          cacheReadTokens: Number.parseInt(total.cacheReadTokens || '0', 10) || 0,
          cacheWriteTokens: Number.parseInt(total.cacheWriteTokens || '0', 10) || 0,
          costUsd: total.costUsd || 0,
        },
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
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        session: nextSession,
        activeTurnId: '',
        turnStatus: ev.status,
        lastError: ev.errorMessage || null,
        sessionUsage: ev.turnUsage
          ? {
              inputTokens: Number.parseInt(ev.turnUsage.inputTokens || '0', 10) || 0,
              outputTokens: Number.parseInt(ev.turnUsage.outputTokens || '0', 10) || 0,
              cacheReadTokens: Number.parseInt(ev.turnUsage.cacheReadTokens || '0', 10) || 0,
              cacheWriteTokens: Number.parseInt(ev.turnUsage.cacheWriteTokens || '0', 10) || 0,
              costUsd: ev.turnUsage.costUsd || 0,
            }
          : prev.sessionUsage,
      };
    }

    case 'slashCommandOutput': {
      const ev = frame.slashCommandOutput;
      if (!ev) return prev;
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        items: [
          ...prev.items,
          {
            id: `slash-${seq}`,
            kind: 'slash',
            turnId,
            command: ev.command,
            text: ev.output,
            isError: ev.isError,
            timestampUnixMs: ts,
          },
        ],
      };
    }

    case 'systemNotice': {
      const ev = frame.systemNotice;
      if (!ev) return prev;
      return {
        ...prev,
        latestSeq: nextLatestSeq,
        items: [
          ...prev.items,
          {
            id: `notice-${seq}`,
            kind: 'system',
            turnId,
            text: `[${ev.level || 'info'}] ${ev.message}`,
            isError: ev.level === 'error',
            timestampUnixMs: ts,
          },
        ],
      };
    }

    default:
      // Safely ignore unknown future oneof branches (design/0001 evolution rule)
      return { ...prev, latestSeq: nextLatestSeq };
  }
}

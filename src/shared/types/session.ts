import type { ApprovalDecisionKind } from '../gen/zephyr/core/v1/ApprovalDecisionKind';
import type { DeleteSessionResponse__Output } from '../gen/zephyr/core/v1/DeleteSessionResponse';
import type { GetSessionSnapshotResponse__Output } from '../gen/zephyr/core/v1/GetSessionSnapshotResponse';
import type { HarnessKind } from '../gen/zephyr/core/v1/HarnessKind';
import type { PendingApproval__Output } from '../gen/zephyr/core/v1/PendingApproval';
import type { SendSessionCommandRequest } from '../gen/zephyr/core/v1/SendSessionCommandRequest';
import type { SendSessionCommandResponse__Output } from '../gen/zephyr/core/v1/SendSessionCommandResponse';
import type { SessionServerFrame__Output } from '../gen/zephyr/core/v1/SessionServerFrame';
import type { SessionSummary__Output } from '../gen/zephyr/core/v1/SessionSummary';
import type { StoredMessage__Output } from '../gen/zephyr/core/v1/StoredMessage';
import type { WorktreeMode } from '../gen/zephyr/core/v1/WorktreeMode';

export type {
  ApprovalDecisionKind,
  DeleteSessionResponse__Output,
  GetSessionSnapshotResponse__Output,
  PendingApproval__Output,
  SendSessionCommandRequest,
  SendSessionCommandResponse__Output,
  SessionServerFrame__Output,
  SessionSummary__Output,
  StoredMessage__Output,
};

export interface CreateSessionInput {
  workspaceRoot: string;
  harnessKind: HarnessKind;
  title?: string;
  worktreeMode?: WorktreeMode;
  worktreeBranch?: string;
  modelProvider?: string;
  modelId?: string;
}

export interface SendSessionCommandInput {
  sessionId: string;
  clientCmdId?: string;
  submitTurn?: {
    prompt: string;
    mentions?: string[];
    modelProvider?: string;
    modelId?: string;
  };
  steer?: { text: string };
  followUp?: { text: string };
  interrupt?: { turnId?: string; reason?: string };
  resolveApproval?: {
    approvalId: string;
    decision: ApprovalDecisionKind;
    updatedInputJson?: string;
    reason?: string;
  };
  slashCommand?: {
    name: string;
    args?: string[];
    rawInput?: string;
  };
}

export interface SessionSnapshotRefreshEvent {
  sessionId: string;
  snapshot: GetSessionSnapshotResponse__Output;
  reason: 'stream_gap' | 'reconnect';
}

import crypto from 'node:crypto';
import type { SendSessionCommandRequest } from '../../../shared/proto-types';
import type {
  CreateSessionInput,
  DeleteSessionResponse__Output,
  GetSessionSnapshotResponse__Output,
  SendSessionCommandInput,
  SendSessionCommandResponse__Output,
  SessionSummary__Output,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';
import type { RpcStreamHub } from '../stream-hub';

export class SessionRpcService {
  constructor(
    private readonly pool: GrpcClientPool,
    private readonly streamHub?: RpcStreamHub,
  ) {}

  public createSession(
    req: CreateSessionInput,
    nodeId?: string,
  ): Promise<SessionSummary__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.createSession(
        {
          workspaceRoot: req.workspaceRoot,
          harnessKind: req.harnessKind,
          title: req.title ?? '',
          worktreeMode: req.worktreeMode ?? 'WORKTREE_MODE_NONE',
          worktreeBranch: req.worktreeBranch ?? '',
          modelProvider: req.modelProvider ?? '',
          modelId: req.modelId ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.session) {
            reject(new Error('CreateSession returned empty session'));
            return;
          }
          resolve(res.session);
        },
      );
    });
  }

  public listSessions(workspaceRoot = '', nodeId?: string): Promise<SessionSummary__Output[]> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.listSessions(
        { workspaceRoot, limit: 200, offset: 0 },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.sessions ?? []);
        },
      );
    });
  }

  public getSessionSnapshot(
    sessionId: string,
    recentEventLimit = 200,
    nodeId?: string,
  ): Promise<GetSessionSnapshotResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.getSessionSnapshot(
        { sessionId, recentEventLimit },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error(`Empty snapshot for session ${sessionId}`));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  public deleteSession(
    req: {
      sessionId: string;
      cleanupWorktree?: boolean;
      forceDirtyWorktree?: boolean;
    },
    nodeId?: string,
  ): Promise<DeleteSessionResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    this.streamHub?.unwatchSession(req.sessionId);
    return new Promise((resolve, reject) => {
      conn.session.deleteSession(
        {
          sessionId: req.sessionId,
          cleanupWorktree: Boolean(req.cleanupWorktree),
          forceDirtyWorktree: Boolean(req.forceDirtyWorktree),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(
            res ?? {
              deleted: false,
              worktreeRemoved: false,
              killedTaskCount: 0,
            },
          );
        },
      );
    });
  }

  public sendSessionCommand(
    req: SendSessionCommandInput,
    nodeId?: string,
  ): Promise<SendSessionCommandResponse__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    const payload: SendSessionCommandRequest = {
      sessionId: req.sessionId,
      clientCmdId: req.clientCmdId || crypto.randomUUID(),
    };
    if (req.submitTurn) {
      payload.submitTurn = {
        prompt: req.submitTurn.prompt,
        mentions: req.submitTurn.mentions ?? [],
        modelProvider: req.submitTurn.modelProvider ?? '',
        modelId: req.submitTurn.modelId ?? '',
      };
    } else if (req.steer) {
      payload.steer = { text: req.steer.text };
    } else if (req.followUp) {
      payload.followUp = { text: req.followUp.text };
    } else if (req.interrupt) {
      payload.interrupt = {
        turnId: req.interrupt.turnId ?? '',
        reason: req.interrupt.reason ?? 'user_interrupt',
      };
    } else if (req.resolveApproval) {
      payload.resolveApproval = {
        approvalId: req.resolveApproval.approvalId,
        decision: req.resolveApproval.decision,
        updatedInputJson: req.resolveApproval.updatedInputJson ?? '',
        reason: req.resolveApproval.reason ?? '',
      };
    } else if (req.slashCommand) {
      payload.slashCommand = {
        name: req.slashCommand.name,
        args: req.slashCommand.args ?? [],
        rawInput: req.slashCommand.rawInput ?? '',
      };
    }

    return new Promise((resolve, reject) => {
      conn.session.sendSessionCommand(
        payload,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty SendSessionCommandResponse'));
            return;
          }
          resolve(res);
        },
      );
    });
  }
}

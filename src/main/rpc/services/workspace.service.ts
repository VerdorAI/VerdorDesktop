import type {
  GetGitStatusResponse__Output,
  MentionCandidate__Output,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  WorktreeInfo__Output,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';

export class WorkspaceRpcService {
  constructor(private readonly pool: GrpcClientPool) {}

  public completeMention(
    workspaceRoot: string,
    query: string,
    limit = 20,
    nodeId?: string,
  ): Promise<MentionCandidate__Output[]> {
    const conn = this.pool.require('WorkspaceService', nodeId);
    return new Promise((resolve, reject) => {
      conn.workspace.completeMention(
        { workspaceRoot, query, limit },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.candidates ?? []);
        },
      );
    });
  }

  public getGitStatus(
    workspaceRoot: string,
    nodeId?: string,
  ): Promise<GetGitStatusResponse__Output> {
    const conn = this.pool.require('WorkspaceService', nodeId);
    return new Promise((resolve, reject) => {
      conn.workspace.getGitStatus(
        { workspaceRoot },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(
            res ?? {
              isGitRepo: false,
              branch: '',
              headCommit: '',
              dirty: false,
              ahead: 0,
              behind: 0,
              changes: [],
            },
          );
        },
      );
    });
  }

  public listWorktrees(
    workspaceRoot: string,
    nodeId?: string,
  ): Promise<WorktreeInfo__Output[]> {
    const conn = this.pool.require('WorkspaceService', nodeId);
    return new Promise((resolve, reject) => {
      conn.workspace.listWorktrees(
        { workspaceRoot },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.worktrees ?? []);
        },
      );
    });
  }

  public listSkills(workspaceRoot: string, nodeId?: string): Promise<SkillInfo__Output[]> {
    const conn = this.pool.require('WorkspaceService', nodeId);
    return new Promise((resolve, reject) => {
      conn.workspace.listSkills(
        { workspaceRoot },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.skills ?? []);
        },
      );
    });
  }

  public listCommands(sessionId: string, nodeId?: string): Promise<SlashCommandInfo__Output[]> {
    const conn = this.pool.require('WorkspaceService', nodeId);
    return new Promise((resolve, reject) => {
      conn.workspace.listCommands(
        { sessionId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.commands ?? []);
        },
      );
    });
  }
}

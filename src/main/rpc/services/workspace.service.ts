import type {
  GetGitStatusResponse__Output,
  MentionCandidate__Output,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  WorktreeInfo__Output,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';

/**
 * `[Main]` `zephyr.core.v1.WorkspaceService` 主进程 RPC 包装器。
 *
 * @remarks
 * 提供工作区 `@` 引用补全、Git 仓库状态、Worktree 列表、可用 Skills 与会话斜杠命令查询。
 */
export class WorkspaceRpcService {
  /**
   * 构造工作区服务 RPC 包装器。
   *
   * @param pool - 主进程多节点 gRPC 连接池
   */
  constructor(private readonly pool: GrpcClientPool) {}

  /**
   * 根据前缀或关键词检索工作区内的 `@` 引用补全候选项（文件、符号等）。
   *
   * @param workspaceRoot - 工作区根路径
   * @param query - 补全过滤关键词
   * @param limit - 最大返回候选数量，默认 `20`
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 匹配到的补全候选列表；缺省时回退为空数组 `[]`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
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

  /**
   * 查询指定工作区的 Git 分支、提交偏移与变更文件状态。
   *
   * @param workspaceRoot - 工作区根路径
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns Git 状态响应；若响应为空则回退为非 Git 仓库默认结构（`isGitRepo: false`）
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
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

  /**
   * 列出目标工作区所属 Git 仓库下的所有 Worktree。
   *
   * @param workspaceRoot - 工作区根路径
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns Worktree 信息数组；缺省时回退为空数组 `[]`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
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

  /**
   * 查询目标工作区可见的可用 Skill 列表。
   *
   * @param workspaceRoot - 工作区根路径
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns Skill 描述数组；缺省时回退为空数组 `[]`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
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

  /**
   * 查询指定会话上下文中可触发的斜杠命令（Slash Commands）列表。
   *
   * @param sessionId - 目标会话 ID
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 斜杠命令元信息数组；缺省时回退为空数组 `[]`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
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

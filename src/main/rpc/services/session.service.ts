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

/**
 * `[Main]` `verdor.core.v1.SessionService` 主进程 RPC 包装器。
 *
 * @remarks
 * 封装会话创建、查询、快照拉取、删除及交互命令下发。若构造时传入了 {@link RpcStreamHub}，
 * 则在调用 {@link deleteSession} 前会主动取消该会话的活跃流订阅，防止删除期间继续推送陈旧帧。
 */
export class SessionRpcService {
  /**
   * 构造会话服务 RPC 包装器。
   *
   * @param pool - 主进程多节点 gRPC 连接池
   * @param streamHub - 可选流订阅中心，用于在删除会话时提前清理推送流
   */
  constructor(
    private readonly pool: GrpcClientPool,
    private readonly streamHub?: RpcStreamHub,
  ) {}

  /**
   * 在指定节点创建新的 AI 会话实例。
   *
   * @param req - 会话创建参数（工作区路径、Harness 类型及可选模型/Worktree 配置；`title` 默认为空，`worktreeMode` 默认 `'WORKTREE_MODE_NONE'`）
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 新建会话的摘要信息
   * @throws Error 未连接节点同步抛错；gRPC 失败或服务端返回空 `session` 时异步拒绝
   */
  public createSession(
    req: CreateSessionInput,
    nodeId?: string,
  ): Promise<SessionSummary__Output> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.createSession(
        {
          workspaceRoot: req.workspaceRoot ?? '',
          harnessKind: req.harnessKind,
          title: req.title ?? '',
          worktreeMode: req.worktreeMode ?? 'WORKTREE_MODE_NONE',
          worktreeBranch: req.worktreeBranch ?? '',
          modelProvider: req.modelProvider ?? '',
          modelId: req.modelId ?? '',
          projectId: req.projectId ?? '',
          repoIds: req.repoIds ? [...req.repoIds] : [],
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

  /**
   * 列举指定工作区（或全部工作区）下的会话摘要列表。
   *
   * @remarks
   * 当前单次请求固定以 `limit: 200`、`offset: 0` 拉取会话列表。
   *
   * @param workspaceRoot - 按工作区根路径过滤；传入空字符串 `''` 时返回全部会话
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 会话摘要数组；缺省时回退为空数组 `[]`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public listSessions(
    workspaceRoot = '',
    nodeId?: string,
    projectId = '',
  ): Promise<SessionSummary__Output[]> {
    const conn = this.pool.require('SessionService', nodeId);
    return new Promise((resolve, reject) => {
      conn.session.listSessions(
        { workspaceRoot, projectId, limit: 200, offset: 0 },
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

  /**
   * 获取指定会话的完整状态快照与最近事件序列。
   *
   * @remarks
   * 除页面初始化外，{@link RpcStreamHub} 在收到 `STREAM_GAP` 断流事件时也会调用本方法执行全量快照恢复。
   *
   * @param sessionId - 目标会话 ID
   * @param recentEventLimit - 期望返回的最近事件条数上限，默认 `200`
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 包含消息历史、待审批请求与 `latestSeq` 的完整会话快照
   * @throws Error 未连接节点同步抛错；gRPC 失败或响应为空时异步拒绝
   */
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

  /**
   * 删除指定会话，并按需清理其关联的 Git Worktree。
   *
   * @remarks
   * 发起 RPC 前会同步调用 `streamHub?.unwatchSession(req.sessionId)` 终止对应会话流并清除合并缓存。
   *
   * @param req - 删除选项（含 `sessionId`、可选 `cleanupWorktree` 与 `forceDirtyWorktree`）
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 删除结果摘要；若响应为空则回退为 `{ deleted: false, worktreeRemoved: false, killedTaskCount: 0 }`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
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

  /**
   * 向会话派发控制或对话命令（提交轮次、引导、追问、中断、审批裁决或斜杠命令）。
   *
   * @remarks
   * 若 `req.clientCmdId` 缺省或为空串，会自动使用 `crypto.randomUUID()` 生成幂等请求 ID；
   * 仅填充最先匹配到的命令分支（按 `submitTurn` > `steer` > `followUp` > `interrupt` > `resolveApproval` > `slashCommand` 顺序），
   * 其中 `interrupt.reason` 默认 `'user_interrupt'`。
   *
   * @param req - 会话命令请求输入
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 守护进程返回的命令确认结果
   * @throws Error 未连接节点同步抛错；gRPC 失败或响应为空时异步拒绝
   */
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

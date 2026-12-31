/**
 * `[Main]` `BackgroundService` 交互终端 PTY、异步后台任务与只读历史日志 gRPC 包装服务（`design/0012`、`design/0081`、`design/0085`）。
 */

import {
  normalizeBackgroundTaskSummary,
  normalizeTaskTimelineEvent,
  type BackgroundTaskHistoryQuery,
  type BackgroundTaskSummary__Output,
  type ControlBackgroundResponse__Output,
  type DeleteBackgroundTaskHistoryResponse__Output,
  type GetQuickShellTranscriptInput,
  type GetQuickShellTranscriptResponse__Output,
  type RunQuickShellInput,
  type RunQuickShellResponse__Output,
  type SerializedBackgroundTaskHistory,
  type TaskScope,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';
import type { RpcStreamHub } from '../stream-hub';

/**
 * `[Main]` `verdor.core.v1.BackgroundService` 主进程 RPC 包装器。
 *
 * @remarks
 * 负责创建交互式用户终端、查询后台任务列表以及向运行中的 PTY 进程发送输入、尺寸变更、
 * 视口所有权声明或强制终止指令。若构造时注入了 {@link RpcStreamHub}，则在调用
 * {@link killBackgroundTask} 时会提前取消该任务的流订阅。
 */
export class BackgroundRpcService {
  /**
   * 构造后台任务与终端服务 RPC 包装器。
   *
   * @param pool - 主进程多节点 gRPC 连接池
   * @param streamHub - 可选流订阅中心，用于在终止任务时同步注销 PTY 推送流
   */
  constructor(
    private readonly pool: GrpcClientPool,
    private readonly streamHub?: RpcStreamHub,
  ) {}

  /**
   * 在目标工作区下创建新的用户交互式 PTY 终端任务。
   *
   * @param req - 终端初始化配置（工作区路径、初始列/行数，以及可选 `shell` 与标题 `title`）
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 创建成功后的后台任务摘要信息
   * @throws Error 未连接节点同步抛错；gRPC 失败或响应缺少 `task` 字段时异步拒绝
   */
  public createUserTerminal(
    req: {
      workspaceRoot: string;
      shell?: string;
      cols: number;
      rows: number;
      title?: string;
    },
    nodeId?: string,
  ): Promise<BackgroundTaskSummary__Output> {
    const conn = this.pool.require('BackgroundService', nodeId);
    return new Promise((resolve, reject) => {
      conn.background.createUserTerminal(
        {
          workspaceRoot: req.workspaceRoot,
          shell: req.shell ?? '',
          cols: req.cols,
          rows: req.rows,
          title: req.title ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.task) {
            reject(new Error('CreateUserTerminal returned empty task'));
            return;
          }
          resolve(normalizeBackgroundTaskSummary(res.task));
        },
      );
    });
  }

  /**
   * 按会话、工作区或任务作用域过滤查询后台任务列表。
   *
   * @param req - 可选过滤条件（`sessionId`、`workspaceRoot` 默认 `''`，`scope` 默认 `'TASK_SCOPE_UNSPECIFIED'`）
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 匹配的后台任务摘要数组；缺省时回退为空数组 `[]`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public listBackgroundTasks(
    req?: {
      sessionId?: string;
      workspaceRoot?: string;
      scope?: TaskScope;
      includeHistorical?: boolean;
      includeAutomations?: boolean;
    },
    nodeId?: string,
  ): Promise<BackgroundTaskSummary__Output[]> {
    const conn = this.pool.require('BackgroundService', nodeId);
    return new Promise((resolve, reject) => {
      conn.background.listBackgroundTasks(
        {
          sessionId: req?.sessionId ?? '',
          workspaceRoot: req?.workspaceRoot ?? '',
          scope: req?.scope ?? 'TASK_SCOPE_UNSPECIFIED',
          includeHistorical: Boolean(req?.includeHistorical),
          includeAutomations: Boolean(req?.includeAutomations),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve((res?.tasks ?? []).map((task) => normalizeBackgroundTaskSummary(task)));
        },
      );
    });
  }

  /**
   * 读取指定后台任务或定时计划的历史日志分片与结构化时间线事件。
   *
   * @param req - 历史查询参数（`taskId` 及可选偏移窗口与事件条数上限）
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 经独立字节数组拷贝隔离的历史响应对象
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public getBackgroundTaskHistory(
    req: BackgroundTaskHistoryQuery,
    nodeId?: string,
  ): Promise<SerializedBackgroundTaskHistory> {
    const conn = this.pool.require('BackgroundService', nodeId);
    return new Promise((resolve, reject) => {
      conn.background.getBackgroundTaskHistory(
        {
          taskId: req.taskId,
          ...(req.tailBytes !== undefined ? { tailBytes: String(req.tailBytes) } : {}),
          ...(req.beforeOffset !== undefined ? { beforeOffset: String(req.beforeOffset) } : {}),
          ...(req.afterOffset !== undefined ? { afterOffset: String(req.afterOffset) } : {}),
          ...(req.eventLimit !== undefined ? { eventLimit: req.eventLimit } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          const rawChunk: unknown = res?.logChunk;
          let logChunk: Uint8Array;
          if (rawChunk instanceof Uint8Array && rawChunk.byteLength > 0) {
            // 拷贝隔离至独立 Uint8Array，防止共享 Node Buffer 池经 IPC 结构化克隆越界。
            logChunk = new Uint8Array(rawChunk.byteLength);
            logChunk.set(rawChunk);
          } else if (typeof rawChunk === 'string' && rawChunk.length > 0) {
            const buf = Buffer.from(rawChunk, 'base64');
            logChunk = new Uint8Array(buf.byteLength);
            logChunk.set(buf);
          } else {
            logChunk = new Uint8Array(0);
          }
          resolve({
            task: res?.task ? normalizeBackgroundTaskSummary(res.task) : null,
            logChunk,
            startOffset: String(res?.startOffset ?? '0'),
            endOffset: String(res?.endOffset ?? '0'),
            earliestAvailableOffset: String(res?.earliestAvailableOffset ?? '0'),
            hasMoreBefore: Boolean(res?.hasMoreBefore),
            events: Array.isArray(res?.events)
              ? res.events.map((ev) => normalizeTaskTimelineEvent(ev))
              : [],
          });
        },
      );
    });
  }

  /**
   * 删除指定已结束后台任务的历史持久化记录与本地日志，并先期注销其流订阅。
   *
   * @param taskId - 后台任务 ID
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 删除响应
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public deleteBackgroundTaskHistory(
    taskId: string,
    nodeId?: string,
  ): Promise<DeleteBackgroundTaskHistoryResponse__Output> {
    const conn = this.pool.require('BackgroundService', nodeId);
    this.streamHub?.unwatchBackground(taskId, conn.nodeId);
    return new Promise((resolve, reject) => {
      conn.background.deleteBackgroundTaskHistory(
        { taskId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            deleted: Boolean(res?.deleted),
            taskId: res?.taskId || taskId,
          });
        },
      );
    });
  }

  /**
   * 向指定后台任务的 PTY 标准输入写入文本或原始字节序列。
   *
   * @param taskId - 后台任务 ID
   * @param data - 待写入内容；传入 `string` 时按 UTF-8 编码为 `Buffer`
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 控制响应；若服务端返回空则默认回退为 `{ ok: true, message: '', task: null }`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public writePtyInput(
    taskId: string,
    data: string | Uint8Array,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    const conn = this.pool.require('BackgroundService', nodeId);
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
    return new Promise((resolve, reject) => {
      conn.background.controlBackground(
        { taskId, writePtyInput: { data: buf } },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res ?? { ok: true, message: '', task: null });
        },
      );
    });
  }

  /**
   * 调整指定后台任务 PTY 的终端行列尺寸。
   *
   * @param taskId - 后台任务 ID
   * @param cols - 终端列数
   * @param rows - 终端行数
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 控制响应；若服务端返回空则回退为 `{ ok: true, message: '', task: null }`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public resizePty(
    taskId: string,
    cols: number,
    rows: number,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    const conn = this.pool.require('BackgroundService', nodeId);
    return new Promise((resolve, reject) => {
      conn.background.controlBackground(
        { taskId, resizePty: { cols, rows } },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res ?? { ok: true, message: '', task: null });
        },
      );
    });
  }

  /**
   * 声明当前桌面客户端接管指定后台任务 PTY 的视口所有权并同步尺寸。
   *
   * @param taskId - 后台任务 ID
   * @param cols - 当前视口列数
   * @param rows - 当前视口行数
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 控制响应；若服务端返回空则回退为 `{ ok: true, message: '', task: null }`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public claimViewport(
    taskId: string,
    cols: number,
    rows: number,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    const conn = this.pool.require('BackgroundService', nodeId);
    return new Promise((resolve, reject) => {
      conn.background.controlBackground(
        { taskId, claimViewport: { cols, rows } },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res ?? { ok: true, message: '', task: null });
        },
      );
    });
  }

  /**
   * 终止指定后台任务或终端进程，并先期注销其流订阅。
   *
   * @param taskId - 后台任务 ID
   * @param force - 为 `true` 时请求强制杀死进程（如 `SIGKILL`），默认 `false`
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 控制响应；若服务端返回空则回退为 `{ ok: true, message: '', task: null }`
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public killBackgroundTask(
    taskId: string,
    force = false,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    const conn = this.pool.require('BackgroundService', nodeId);
    this.streamHub?.unwatchBackground(taskId, conn.nodeId);
    return new Promise((resolve, reject) => {
      conn.background.controlBackground(
        { taskId, killTask: { force } },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res ?? { ok: true, message: '', task: null });
        },
      );
    });
  }

  /**
   * 在指定会话或工作区目录中启动单命令 PTY 快捷终端（`design/0104`）。
   *
   * @param req - 快捷终端启动参数
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 归一化后的快捷终端启动响应
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public runQuickShell(
    req: RunQuickShellInput,
    nodeId?: string,
  ): Promise<RunQuickShellResponse__Output> {
    const conn = this.pool.require('BackgroundService', nodeId);
    return new Promise((resolve, reject) => {
      conn.background.runQuickShell(
        {
          sessionId: req.sessionId ?? '',
          workspaceRoot: req.workspaceRoot ?? '',
          workingDir: req.workingDir ?? '',
          command: req.command,
          shellHint: req.shellHint ?? '',
          ...(req.source ? { source: req.source } : {}),
          sourceMessageId: req.sourceMessageId ?? '',
          ...(req.sourceBlockIndex !== undefined ? { sourceBlockIndex: req.sourceBlockIndex } : {}),
          ...(req.cols !== undefined ? { cols: req.cols } : {}),
          ...(req.rows !== undefined ? { rows: req.rows } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            task: res?.task ? normalizeBackgroundTaskSummary(res.task) : null,
          });
        },
      );
    });
  }

  /**
   * 按行窗或关键字读取快捷终端清洗后的完整输出文本（`design/0104`）。
   *
   * @param req - 快捷终端输出检索请求
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 归一化后的输出文本分页响应
   * @throws Error 未连接节点同步抛错；gRPC 失败时异步拒绝
   */
  public getQuickShellTranscript(
    req: GetQuickShellTranscriptInput,
    nodeId?: string,
  ): Promise<GetQuickShellTranscriptResponse__Output> {
    const conn = this.pool.require('BackgroundService', nodeId);
    const hasStart = req.startLine !== undefined && req.startLine > 0;
    const hasLineCount = req.lineCount !== undefined && req.lineCount > 0;
    return new Promise((resolve, reject) => {
      conn.background.getQuickShellTranscript(
        {
          taskId: req.taskId,
          ...(hasStart ? { startLine: req.startLine } : {}),
          ...(hasStart && hasLineCount ? { endLine: req.startLine! + req.lineCount! - 1 } : {}),
          ...(!hasStart && hasLineCount ? { tailLines: req.lineCount } : {}),
          ...(req.grep ? { grep: req.grep } : {}),
          ...(req.maxBytes !== undefined ? { maxBytes: req.maxBytes } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            taskId: String(res?.taskId ?? req.taskId),
            content: String(res?.content ?? ''),
            startLine: Number(res?.startLine ?? 0) || 0,
            endLine: Number(res?.endLine ?? 0) || 0,
            totalLines: Number(res?.totalLines ?? 0) || 0,
            totalBytes: String(res?.totalBytes ?? '0'),
            truncated: Boolean(res?.truncated),
            rawLogRolled: Boolean(res?.rawLogRolled),
            binaryOmitted: Boolean(res?.binaryOmitted),
            transcriptDisplayPath: String(res?.transcriptDisplayPath ?? ''),
          });
        },
      );
    });
  }
}

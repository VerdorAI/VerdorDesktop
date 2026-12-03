/**
 * `[Renderer]` 会话列表分组、断流补偿提示与 Session Store 类型契约定义。
 */

import type {
  ApprovalDecisionKind,
  CreateSessionInput,
  NoticeFrame__Output,
  SendSessionCommandInput,
  SendSessionCommandResponse__Output,
  SessionServerFrame__Output,
  SessionSnapshotRefreshEvent,
  SessionSummary__Output,
} from '@shared/types/index';
import type { SessionViewState, TimelineTurn } from '@/entities/timeline/index';

// ==============================
// 导出分组与事件提示模型
// ==============================

/**
 * 左侧边栏按项目工作区聚合后的会话分组数据结构。
 */
export interface ProjectSessionGroup {
  /** 项目工作区根目录路径；未绑定工作区的会话统一归入空字符串 `""`。 */
  readonly workspaceRoot: string;
  /** 经路径提取的项目展示名称；未绑定工作区时固定为 `'未绑定工作区'`。 */
  readonly projectName: string;
  /** 组内按最近更新时间降序排列的会话摘要列表。 */
  readonly sessions: readonly SessionSummary__Output[];
  /** 当前项目分组内包含的会话总数。 */
  readonly sessionCount: number;
  /** 当前项目分组内所有会话累计待处理的权限审批总数。 */
  readonly pendingApprovalCount: number;
  /** 组内所有会话中最新的更新或创建 Unix 毫秒时间戳。 */
  readonly latestUpdatedUnixMs: number;
}

/**
 * 流式连接出现丢帧或重连后，由快照同步触发的顶部横幅提示信息。
 */
export interface StreamGapNotice {
  /** 触发快照补偿的目标会话 ID。 */
  readonly sessionId: string;
  /** 触发原因：`'stream_gap'`（序列号断档丢帧）或 `'reconnect'`（断线重连恢复）。 */
  readonly reason: 'stream_gap' | 'reconnect';
  /** 向用户展示的中文同步提示文本。 */
  readonly message: string;
  /** 生成该提示的本地 Unix 毫秒时间戳。 */
  readonly timestampUnixMs: number;
}

// ==============================
// 导出 Store 状态与动作契约
// ==============================

/**
 * 会话状态库（`useSessionStore`）的状态字段与操作契约。
 */
export interface SessionStoreState {
  /** 当前已拉取的会话摘要列表。 */
  sessions: SessionSummary__Output[];
  /** 当前选中并正在监听流式事件的会话 ID；处于新建草稿态时为 `null`。 */
  activeSessionId: string | null;
  /** 新建会话草稿态默认绑定的工作区根目录。 */
  draftWorkspaceRoot: string;
  /** 当前会话时间线的完整归约视图状态。 */
  view: SessionViewState;
  /**
   * 冻结的历史已完成回合列表，从 `view.committedTurns` 独立镜像暴露以支持 `React.memo` 细粒度订阅。
   */
  committedTurns: readonly TimelineTurn[];
  /**
   * 当前正在流式输出的尾部活跃回合，与 `committedTurns` 隔离以防止历史消息随流式分片重渲染。
   */
  activeTurn: TimelineTurn | null;
  /** 是否正在拉取会话摘要列表。 */
  loadingSessions: boolean;
  /** 是否正在加载选中会话的历史快照。 */
  loadingSnapshot: boolean;
  /** 是否正在发送会话控制或对话输入指令。 */
  sendingCommand: boolean;
  /** 断流或重连快照同步通知横幅状态；无提示或已关闭时为 `null`。 */
  streamGapNotice: StreamGapNotice | null;
  /** 各会话 ID 对应的待处理权限审批计数映射表（与 `pendingApprovalIdsBySession` 保持严格一致）。 */
  pendingApprovalBySession: Record<string, number>;
  /** 按会话 ID 追踪未决审批 `approvalId` 集合（用于双路通知幂等去重，防止重复扣减）。 */
  pendingApprovalIdsBySession: Record<string, string[]>;
  /** 按顶层父会话 ID 索引的单层派生 `SubSession` 列表映射表（保持侧栏安静收纳）。 */
  subSessionsByParentId: Record<string, SessionSummary__Output[]>;
  /** 按父会话 ID 索引的子会话列表加载态映射表。 */
  loadingSubSessionsByParentId: Record<string, boolean>;

  /**
   * 刷新顶层会话列表（默认 `includeSubsessions: false`，防御性过滤子会话）；请求失败时保留当前 `sessions` 不抛出异常。
   */
  refreshSessions: (workspaceRoot?: string, projectId?: string) => Promise<SessionSummary__Output[]>;
  /**
   * 按指定父会话 ID 拉取其派生的全部 `SubSession`（带代次防脏写守卫，避免切会话乱序覆盖）。
   */
  loadSubSessions: (parentSessionId: string) => Promise<SessionSummary__Output[]>;
  /**
   * 将单条子会话摘要写入或原地更新至 `subSessionsByParentId[parentSessionId]`。
   */
  upsertSubSession: (subSession: SessionSummary__Output) => void;
  /**
   * 从 `subSessionsByParentId` 移除已删除的子会话记录。
   */
  removeSubSession: (parentSessionId: string, subSessionId: string) => void;
  /**
   * 中止（打断）指定子会话的当前执行并乐观同步本地子会话状态。
   */
  cancelSubSession: (
    subSessionId: string,
    reason?: string,
  ) => Promise<SendSessionCommandResponse__Output>;
  /**
   * 切换激活会话：先冲刷旧会话缓冲帧并取消旧会话监听，再拉取快照、恢复状态并挂载新会话流监听。
   *
   * @remarks
   * 若快照加载失败，构造包含 `lastError` 的降级空视图返回，保证界面平稳呈现错误状态。
   */
  selectSession: (sessionId: string) => Promise<SessionViewState>;
  /**
   * 退出当前活跃会话（先冲刷帧并 `unwatchSession`）进入新建会话草稿空态，并可选更新默认工作区路径。
   */
  openNewSessionDraft: (workspaceRoot?: string) => void;
  /**
   * 创建新会话、记录最近工作区偏好并立即刷新列表与切换激活该会话。
   */
  createSession: (input: CreateSessionInput) => Promise<SessionSummary__Output>;
  /**
   * 删除指定会话（可选清理关联 Worktree）；若恰好删除当前激活会话，自动切换至剩余首个会话或重置空视图。
   */
  deleteSession: (req: {
    sessionId: string;
    cleanupWorktree?: boolean;
    forceDirtyWorktree?: boolean;
  }) => Promise<void>;
  /**
   * 向守护进程发送会话控制或提问指令；出错时复位 `sendingCommand` 并继续抛出异常。
   */
  sendCommand: (req: SendSessionCommandInput) => Promise<SendSessionCommandResponse__Output>;
  /**
   * 针对当前活跃会话中的指定审批单提交裁决；若当前无激活会话则返回 `null`。
   */
  resolveApproval: (
    approvalId: string,
    decision: ApprovalDecisionKind,
    options?: { updatedInputJson?: string; reason?: string },
  ) => Promise<SendSessionCommandResponse__Output | null>;
  /**
   * 将流式下行帧写入 20ms 合流批处理器；非当前激活会话的帧将被自动丢弃。
   */
  enqueueSessionFrame: (frame: SessionServerFrame__Output) => void;
  /** 批量将同一批会话帧归约合并到当前视图状态并同步更新待审批计数。 */
  applyBatchedFrames: (frames: readonly SessionServerFrame__Output[]) => void;
  /** 立即冲刷批处理器中尚未提交的挂起流式帧（在切会话或应用快照前调用）。 */
  flushPendingFrames: () => void;
  /**
   * 应用断流/重连后的全量快照补偿，清除挂起增量队列并显示恢复提示横幅。
   */
  applySnapshotRefresh: (payload: SessionSnapshotRefreshEvent) => void;
  /** 关闭断流/重连快照提示横幅。 */
  dismissStreamGapNotice: () => void;
  /**
   * 处理全局通知帧（`sessionChanged`、`approvalPending`、`approvalResolved`）。
   */
  handleNotice: (frame: NoticeFrame__Output) => void;
  /** 销毁流式批处理器并将所有会话列表、视图与计数状态重置为初始空值。 */
  reset: () => void;
}

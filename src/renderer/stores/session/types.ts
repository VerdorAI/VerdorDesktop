/**
 * `[Renderer]` 会话列表分组、断流补偿提示与 Session Store 类型契约定义。
 */

import type {
  ApprovalDecisionKind,
  BatchDeleteTagDefinitionsResult,
  BatchUpdateSessionTagsInput,
  BatchUpdateSessionTagsResult,
  CallbackFrame__Output,
  CreateSessionInput,
  ForkSessionInput,
  ForkSessionResponse__Output,
  GetSessionCommandResultResponse__Output,
  MergeTagDefinitionsInput,
  MergeTagDefinitionsResult,
  NoticeFrame__Output,
  PendingApproval__Output,
  RedoSessionInput,
  RedoSessionResponse__Output,
  RollbackSessionInput,
  RollbackSessionResponse__Output,
  SendSessionCommandInput,
  SendSessionCommandResponse__Output,
  SessionServerFrame__Output,
  SessionSnapshotRefreshEvent,
  SessionSummary__Output,
  SessionTagDefinition__Output,
  StreamErrorEvent,
  TurnAttachmentInput,
  UpdateSessionMetadataInput,
  UpsertTagDefinitionInput,
} from '@shared/types/index';
import type { SessionViewState, TimelineTurn } from '@/entities/timeline/index';

// ==============================
// 导出分组与事件提示模型
// ==============================

import type { ActiveSessionKey } from '../activeSessionBridge';

/**
 * 跨设备会话聚合视图中的单条会话记录（显式携带归属 `nodeId`）。
 */
export interface AggregatedSessionEntry {
  readonly nodeId: string;
  readonly session: SessionSummary__Output;
}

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

/**
 * 冷启动激活时间轴单步节点的运行态枚举。
 */
export type BootstrapStepRuntimeStatus =
  | 'running'
  | 'completed'
  | 'skipped'
  | 'failed'
  | 'auth_required';

/**
 * 冷启动激活时间轴中的单步进度记录（供 `WelcomeStage` 与 `SessionChatPage` 跨路由无缝接力）。
 */
export interface BootstrapStepItem {
  /** 稳定节点标识（按 `phase` 映射去重）。 */
  readonly id: string;
  /** 阶段键（如 `project_projection`、`worktree_create`、`skill_mcp_prepare`、`harness_launch`、`acp_handshake`、`ready`、`fallback_create`）。 */
  readonly phase: string;
  /** 当前阶段状态。 */
  readonly status: BootstrapStepRuntimeStatus;
  /** 脱敏后的客体标签（项目展示名/分支名/Provider 名）。 */
  readonly target: string;
  /** 同一 `phase` 原地刷新的子进度副文本。 */
  readonly detail: string;
  /** 阶段耗时（毫秒）。 */
  readonly durationMs: number;
  /** 本地开始时间戳（毫秒）。 */
  readonly startedAtMs: number;
  /** 失败时的结构化错误摘要。 */
  readonly errorMessage?: string;
  /** 失败时的结构化错误原因码（客户端按当前语种本地渲染权威）。 */
  readonly errorReason?: string;
  /** 失败时的白名单错误参数字典。 */
  readonly errorMetadata?: Readonly<Record<string, string>>;
}

/**
 * 已就绪会话在 `SessionStore` 中跨路由接力的冷启动摘要快照（仅内存态保存）。
 */
export interface SessionBootstrapRecord {
  /** 已创建并就绪的目标会话 ID。 */
  readonly sessionId: string;
  /** 已结算的激活阶段列表。 */
  readonly steps: readonly BootstrapStepItem[];
  /** 已播完入场动效的节点 ID 列表（供接管后阻止重复模糊入场）。 */
  readonly animatedStepIds: readonly string[];
  /** 全程冷启动耗时（毫秒）。 */
  readonly totalDurationMs: number;
  /** 是否走了一元 `CreateSession` 降级路径。 */
  readonly isFallback: boolean;
  /** 首次切入 `SessionChatPage` 时是否播放一次从展开态丝绒收起为单行摘要的过渡动画。 */
  readonly animateCollapse?: boolean;
}

/**
 * 冷启动期间同步给 `TitleBar` 与 `PetStore` 的轻量化临时状态。
 */
export interface ActiveBootstrapHeader {
  /** 首条输入截断生成的临时会话标题。 */
  readonly title: string;
  /** 具名 Provider 展示名（如 `Antigravity`、`Bamboo`）。 */
  readonly providerName: string;
  /** 当前冷启动状态（用于驱动 `Pet` 心情联动）。 */
  readonly status: 'bootstrapping' | 'auth_required' | 'failed';
}

// ==============================
// 导出 Store 状态与动作契约
// ==============================

/**
 * 会话状态库（`useSessionStore`）的状态字段与操作契约。
 */
export interface OptimisticApprovalDismissSnapshot {
  readonly sessionId: string;
  readonly approval: PendingApproval__Output;
  readonly prevPendingDecision: boolean;
  readonly prevSessionWaitingForDecision: boolean;
  readonly prevRuntimeWaitingForDecision: boolean;
  readonly prevRuntimeWaitingDecisionTurnId: string;
  readonly prevRuntimeStateRevision: string;
}

/** `[Renderer]` 会话管理、流式合流、待审批裁决与统一标签 Zustand Store 完整状态与动作契约（`design/0019`、`design/0082`、`design/0085`）。 */
/**
 * 会话切换/创建时的对话优先入场编排控制选项（`spec/0020`）。
 */
export interface SessionEntranceOptions {
  /**
   * 显式指定入场编排模式：
   * - `'auto'`（默认）：依据当前是否已挂载右侧舞台自动区分 `'session-switch'` 与 `'route-enter'`；
   * - `'new-session'`：由欢迎页或输入舱发起的新会话，等待首条消息与 `MagicSendGenie` 落稳后再展右侧；
   * - `'none'`：豁免门禁（如 `/projects` 页内嵌直聊 `WorkspaceInlineChatPane`）。
   */
  readonly entranceMode?: 'auto' | 'new-session' | 'welcome-handoff' | 'none';
  /** 首条乐观消息关联的 `clientCmdId`，供 `<FirstMessage />` 精确认领 `MagicSendGenie` 飞行（P0-3）。 */
  readonly firstMessageClientCmdId?: string;
  /** 新建会话在切换 `activeSessionId` 与 `selectSession` 之前执行的前置登记回调（支持异步以承载欢迎态右侧栏原子接力，design/0102）。 */
  readonly beforeSelectCreated?: (created: SessionSummary__Output) => void | Promise<void>;
}

export interface SessionStoreState {
  /** 当前按 `viewScope` 投影的顶层会话摘要列表（兼容单节点消费者）。 */
  sessions: SessionSummary__Output[];
  /** 按节点 ID 分桶隔离的会话摘要列表（多设备并发池真源）。 */
  sessionsByNode: Record<string, SessionSummary__Output[]>;
  /** 会话 ID 到归属节点 ID 的快速索引表。 */
  nodeIdBySessionId: Record<string, string>;
  /** 当前激活会话的 `(nodeId, sessionId)` 复合键；草稿态时为 `null`。 */
  activeSessionKey: { readonly nodeId: string; readonly sessionId: string } | null;
  /** 全局可复用的会话标签定义清单（含用户自选 Lucide 图标与 6 档语义色）。 */
  tagDefinitions: SessionTagDefinition__Output[];
  /** 按设备节点 ID 严格分桶隔离的会话标签定义字典（多设备并发池真源）。 */
  tagDefinitionsByNode: Record<string, SessionTagDefinition__Output[]>;
  /** 是否正在拉取全局标签定义清单。 */
  loadingTagDefinitions: boolean;
  /** 当前选中并正在监听流式事件的会话 ID；处于新建草稿态时为 `null`。 */
  activeSessionId: string | null;
  /** 当前在主画布内只读查看的外部子代理 ID（`null` 表示处于主对话视图）。 */
  activeSubagentId: string | null;
  /** 新建会话草稿态默认绑定的工作区根目录。 */
  draftWorkspaceRoot: string;
  /** 新建会话草稿态预选的 Skill 名称列表（与顶栏 `SessionSkillsPopover mode="draft"` 单一真源共享）。 */
  draftSkillNames: string[];
  /** 新建会话草稿态预带的全局标签 `tagId` 列表（从「标签管理」点击「新建对话」时注入，`design/0082`）。 */
  draftTagIds: string[];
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
  /** 按节点分桶的未归档会话服务端总数（含子会话；供分页懒加载判断剩余量）。 */
  sessionsTotalByNode: Record<string, number>;
  /** 按节点分桶标记是否仍有尚未载入的更早对话页。 */
  sessionsHasMoreByNode: Record<string, boolean>;
  /** 按节点分桶标记是否正在触底追加下一页对话。 */
  loadingMoreSessionsByNode: Record<string, boolean>;
  /** 最近一次向后端发起远端检索的查询词（仅当存在未载入历史页时启用）。 */
  remoteSearchQuery: string;
  /** 是否正在向后端执行全量历史会话检索。 */
  remoteSearchLoading: boolean;
  /** 后端远端检索命中的补充顶层会话（按节点分桶隔离，不污染分页主列表偏移量）。 */
  remoteSearchSessionsByNode: Record<string, SessionSummary__Output[]>;
  /** 是否正在加载选中会话的历史快照。 */
  loadingSnapshot: boolean;
  /**
   * 当前活跃会话全量快照水合提交代次（`selectSession` 热缓存/远端快照提交、`applySnapshotRefresh` 与补拉快照时单调递增）。
   * 供时间轴准确区分「快照中早已存在的历史内容」与「切入后实时流式新到达的内容」，杜绝已有文字误播流式高斯模糊。
   */
  snapshotHydrationEpoch: number;
  /** 是否正在向上分页懒加载更早期的历史消息。 */
  loadingOlderMessages: boolean;
  /** 向上分页加载更早历史失败时的错误摘要；加载中、成功或切换会话后清零（BUG 0148）。 */
  olderMessagesError: string | null;
  /** 当前激活会话是否正在发送会话控制或对话输入指令（按 `activeSessionId` 从 `inFlightCommandsBySession` 派生）。 */
  sendingCommand: boolean;
  /** 按会话 ID 隔离的在途指令计数表（BUG 0110：消除跨会话互锁与同会话并发提前解锁）。 */
  inFlightCommandsBySession: Record<string, number>;
  /** 仅保存首条正文，不把本地消息写入服务端回合或快照。 */
  firstMessageBySession: Record<string, { text: string; failed: boolean; clientCmdId?: string }>;
  /** 当前激活会话每发起一次用户发言指令（`submitTurn` / `deliverTurn` / `steer` / `followUp`）即单调递增，供时间轴无条件恢复吸底并强制置底（BUG 0118）。 */
  userSendScrollNonce: number;
  /** 断流或重连快照同步通知横幅状态；无提示或已关闭时为 `null`。 */
  streamGapNotice: StreamGapNotice | null;
  /** 各会话 ID 对应的待处理权限审批计数映射表（与 `pendingApprovalIdsBySession` 保持严格一致）。 */
  pendingApprovalBySession: Record<string, number>;
  /** 按会话 ID 追踪未决审批 `approvalId` 集合（用于双路通知幂等去重，防止重复扣减）。 */
  pendingApprovalIdsBySession: Record<string, string[]>;
  /** 各会话 ID 对应的非审批通道待用户决策计数映射表（如未作答的 `ask_question` 中间态）。 */
  pendingDecisionBySession: Record<string, number>;
  /** 各会话中正在 0ms 乐观隐藏的阻塞式提问审批关联的 toolCallId 列表（防同轮 tool_call 降级复活为非阻塞问答卡）。 */
  optimisticallyDismissedQuestionToolIdsBySession: Record<string, readonly string[]>;
  /** 各会话中已提交但尚待服务端收敛的非阻塞 AskQuestion 工具 ID 列表（跨会话切换持久化，避免切回后卡片复活）。 */
  submittedQuestionToolIdsBySession: Record<string, readonly string[]>;
  /** 按顶层父会话 ID 索引的单层派生 `SubSession` 列表映射表（保持侧栏安静收纳）。 */
  subSessionsByParentId: Record<string, SessionSummary__Output[]>;
  /** 按父会话 ID 索引的子会话列表加载态映射表。 */
  loadingSubSessionsByParentId: Record<string, boolean>;
  /** 按会话 ID 索引的冷启动激活记录（用于从 `WelcomeStage` 跨路由接力至 `SessionChatPage` 折叠摘要）。 */
  bootstrapRecordBySessionId: Record<string, SessionBootstrapRecord>;
  /** 欢迎舞台冷启动期临时同步至顶栏与桌宠的上下文摘要；空闲时为 `null`。 */
  activeBootstrapHeader: ActiveBootstrapHeader | null;
  /** 刚完成冷启动切入会话、正等待初始化折叠与右侧看板完全展开的会话 ID（期间保持输入舱灰色锁定并延后发首条消息）。 */
  pendingInitialRevealSessionId: string | null;
  /** 欢迎页尚未正式发出的草稿缓存（用于切往历史会话后再返回时无损恢复）。 */
  welcomeDraftMarkup: string;
  /** 切换单条草稿预选技能的勾选态（仅更新本地草稿态，绝不修改任何已有会话）。 */
  toggleDraftSkill: (skillName: string) => void;
  /** 整体设置或清空草稿预选技能名称列表（首条消息建会后调用清零）。 */
  setDraftSkillNames: (skillNames: readonly string[]) => void;
  /** 切换单条新建对话预带全局标签的勾选态（仅更新本地草稿态）。 */
  toggleDraftTagId: (tagId: string) => void;
  /** 整体设置或清空新建对话预带全局标签 `tagId` 列表（首条消息建会后自动清零）。 */
  setDraftTagIds: (tagIds: readonly string[]) => void;
  /** 由对话分叉带出的新会话初始草稿（按目标会话 ID 暂存，进入编辑器后一次性消费）。 */
  pendingForkDraftBySession: Record<string, string>;

  /**
   * 查询指定会话归属的节点 ID（缺省回退至活跃节点或 `null`）。
   */
  getSessionNodeId: (sessionId: string) => string | null;
  /**
   * 读取指定节点分桶内的顶层会话摘要列表。
   */
  listSessionsForNode: (nodeId: string) => SessionSummary__Output[];
  /**
   * 按指定 `viewScope`（`'all'` 或具体 `nodeId`）聚合会话列表并按 5 级优先级排序。
   */
  getAggregatedSessions: (viewScope?: 'all' | string) => AggregatedSessionEntry[];
  /**
   * 焦点设备切换时将目标节点的 `tagDefinitionsByNode[nodeId]` 投影至顶层 `tagDefinitions`。
   */
  projectNode: (nodeId: string) => void;
  /**
   * 按 `viewScope` 重新将 `sessionsByNode` 投影至顶层 `sessions`。
   */
  projectSessionsForViewScope: (viewScope?: 'all' | string) => void;
  /**
   * 按显式节点 ID 拉取会话列表并合并写入 `sessionsByNode[nodeId]`（`refreshSessions` 的多节点语义入口）。
   */
  loadSessions: (
    nodeId?: string,
    options?: { readonly workspaceRoot?: string; readonly projectId?: string },
  ) => Promise<SessionSummary__Output[]>;
  /**
   * 刷新顶层会话列表（按页真分页懒加载，默认首页 50 条并自动保留已翻页深度）；请求失败时保留当前 `sessions` 不抛出异常。
   */
  refreshSessions: (
    workspaceRoot?: string,
    projectId?: string,
    nodeId?: string,
  ) => Promise<SessionSummary__Output[]>;
  /**
   * 触底追加下一页历史会话（每次拉取 `SESSION_LIST_PAGE_SIZE = 50` 条并按节点单飞防重入）。
   * 传入 `nodeId` 时仅翻该节点，省略时在多设备 `'all'` 视角下为所有 `hasMore` 节点同步续载下一页。
   */
  loadMoreSessions: (nodeId?: string) => Promise<SessionSummary__Output[]>;
  /**
   * 当存在尚未载入的历史分页时，向后端按标题/标签执行服务端全文检索，将未载入的老对话合并供侧栏展示。
   */
  searchSessionsRemote: (query: string, viewScope?: 'all' | string) => Promise<void>;
  /**
   * 拉取全局可复用的会话标签定义列表；旧版 Daemon 不支持时返回空数组且不抛出异常。
   */
  loadTagDefinitions: (nodeId?: string) => Promise<SessionTagDefinition__Output[]>;
  /**
   * 新建或更新一条全局会话标签定义，并原地刷新本地 `tagDefinitions`。
   */
  upsertTagDefinition: (
    req: UpsertTagDefinitionInput,
    nodeId?: string,
  ) => Promise<SessionTagDefinition__Output>;
  /**
   * 删除一条全局会话标签定义，并同步清理本地定义与各会话缓存绑定。
   */
  deleteTagDefinition: (tagId: string, nodeId?: string) => Promise<void>;
  /**
   * 批量删除多条全局标签定义（旧版 Daemon 返回 `UNIMPLEMENTED` 时自动串行降级调用 `deleteTagDefinition`）。
   */
  batchDeleteTagDefinitions: (
    tagIds: readonly string[],
    nodeId?: string,
  ) => Promise<BatchDeleteTagDefinitionsResult>;
  /**
   * 将一个或多个源全局标签无损合并到指定目标标签，合并后自动刷新标签定义与会话列表。
   */
  mergeTagDefinitions: (
    req: MergeTagDefinitionsInput,
    nodeId?: string,
  ) => Promise<MergeTagDefinitionsResult>;
  /**
   * 对多条会话执行原子批量追加与/或移除全局标签，完成后同步刷新标签计数与活跃会话。
   */
  batchUpdateSessionTags: (
    req: BatchUpdateSessionTagsInput,
    nodeId?: string,
  ) => Promise<BatchUpdateSessionTagsResult>;
  /**
   * 统一更新会话标题、多选关联项目、标签集合、置顶态或已读位点，并原地同步至 `sessions` 与 `view.session`。
   */
  updateSessionMetadata: (
    req: UpdateSessionMetadataInput,
    nodeId?: string,
  ) => Promise<SessionSummary__Output>;
  /**
   * 按指定父会话 ID 拉取其派生的全部 `SubSession`（带代次防脏写守卫，避免切会话乱序覆盖）。
   * 传入 `{ dedupe: true }` 时，若同父会话已有在途请求则直接复用，防止重复并发补拉。
   */
  loadSubSessions: (
    parentSessionId: string,
    options?: { dedupe?: boolean; nodeId?: string },
  ) => Promise<SessionSummary__Output[]>;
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
   * 切入或退出当前会话名下指定外部子代理的只读对话观察视图（传 `null` 返回主对话）。
   */
  focusExternalSubagent: (subagentId: string | null) => void;
  /**
   * 向底层引擎请求独立中止当前会话名下指定的外部只读子代理（需满足 `canCancel === true`）。
   */
  cancelExternalSubagent: (
    subagentId: string,
    parentSessionId?: string,
  ) => Promise<SendSessionCommandResponse__Output>;
  /** 临时介入处于 AI 托管态的协作任务（切换为 `USER_TAKEN_OVER`），旧版 Daemon 不支持时优雅回退本地解锁。 */
  takeoverSession: (
    sessionId: string,
    options?: { interruptActiveTurn?: boolean; reason?: string },
  ) => Promise<SendSessionCommandResponse__Output | null>;
  /** 将处于临时介入态的协作任务一键交还给主对话自动推进（切换为 `AI_MANAGED`）。 */
  releaseSessionControl: (
    sessionId: string,
    options?: { interruptIfRunning?: boolean; handbackNote?: string },
  ) => Promise<SendSessionCommandResponse__Output | null>;

  /**
   * 切换激活会话：先冲刷旧会话缓冲帧并取消旧会话监听，再拉取快照、恢复状态并挂载新会话流监听。
   *
   * @remarks
   * 若快照加载失败，构造包含 `lastError` 的降级空视图返回，保证界面平稳呈现错误状态。
   */
  selectSession: (
    sessionId: string,
    nodeId?: string,
    options?: SessionEntranceOptions,
  ) => Promise<SessionViewState>;
  /**
   * 基于当前 `view.oldestMessageSeq` 游标向前懒加载一页更早期的历史消息并无损合并至时间线顶部。
   */
  loadOlderMessages: () => Promise<void>;
  /**
   * 退出当前活跃会话（先冲刷帧并 `unwatchSession`）进入新建会话草稿空态，并可选更新默认工作区路径。
   */
  openNewSessionDraft: (workspaceRoot?: string) => void;
  /**
   * 创建新会话、记录最近工作区偏好并立即刷新列表与切换激活该会话。
   */
  createSession: (
    input: CreateSessionInput,
    firstMessage?: string,
    targetNodeId?: string,
    options?: SessionEntranceOptions,
  ) => Promise<SessionSummary__Output>;
  /**
   * 写入已就绪会话的冷启动引导记录，供路由接管后零闪烁渲染折叠摘要。
   */
  setSessionBootstrapRecord: (sessionId: string, record: SessionBootstrapRecord) => void;
  /**
   * 标记指定会话的初始化折叠入场动画已启动，防止切换会话后重播折叠动画。
   */
  markBootstrapCollapsePlayed: (sessionId: string) => void;
  /**
   * 设置或清除刚完成冷启动、正等待折叠与看板完全展开再发射首条消息的会话 ID。
   */
  setPendingInitialRevealSessionId: (sessionId: string | null) => void;
  /**
   * 更新或清空当前冷启动顶栏/桌宠联动状态。
   */
  setActiveBootstrapHeader: (header: ActiveBootstrapHeader | null) => void;
  /**
   * 缓存或清空欢迎页未发出草稿（防切会话丢失）。
   */
  setWelcomeDraftMarkup: (markup: string) => void;
  /**
   * 同步将冷启动流已就绪的 `SessionSummary` 水合至列表、偏好并选中激活该会话。
   */
  finalizeCreatedSession: (
    created: SessionSummary__Output,
    workspaceRootHint?: string,
    firstMessage?: string,
    targetNodeId?: string,
    options?: SessionEntranceOptions,
  ) => Promise<SessionSummary__Output>;
  /**
   * 删除指定会话（可选清理关联 Worktree）；若恰好删除当前激活会话，子会话回退至父会话，顶层会话清理并回到默认新建对话空态。
   */
  deleteSession: (req: {
    sessionId: string;
    nodeId?: string;
    cleanupWorktree?: boolean;
    forceDirtyWorktree?: boolean;
  }) => Promise<void>;
  /**
   * 向守护进程发送会话控制或提问指令；出错时复位 `sendingCommand` 并继续抛出异常。
   * 当 `options.optimisticAsync` 为 `true` 时，表示前端已立即乐观落盘直发消息，后台异步发送期间不锁死输入栏与发送按钮。
   */
  sendCommand: (
    req: SendSessionCommandInput,
    options?: { readonly optimisticAsync?: boolean; readonly nodeId?: string },
  ) => Promise<SendSessionCommandResponse__Output>;
  /**
   * 针对当前活跃会话中的指定审批单提交裁决；若当前无激活会话则返回 `null`。
   */
  resolveApproval: (
    approvalId: string,
    decision: ApprovalDecisionKind,
    options?: {
      updatedInputJson?: string;
      reason?: string;
      selectedValue?: string;
      sessionId?: string;
      clientCmdId?: string;
      optimisticAsync?: boolean;
    },
  ) => Promise<SendSessionCommandResponse__Output | null>;
  /**
   * 0ms 乐观隐藏一条即将异步裁决的阻塞式待审批请求（如直接输入文本回答 `AskUserQuestion` 审批），
   * 同步清除侧栏「需处理」计数与决策等待态，并返回供后台失败时精准恢复的回滚快照。
   */
  optimisticallyDismissPendingApproval: (
    sessionId: string,
    approvalId: string,
  ) => OptimisticApprovalDismissSnapshot | null;
  /**
   * 当后台异步审批裁决失败或被拒绝时，按回滚快照无损恢复此前乐观隐藏的待审批项与决策等待态（已收敛则幂等跳过）。
   * 返回 `true` 表示确实恢复了尚未收敛的审批，返回 `false` 表示该审批已由服务端收敛跳过恢复。
   */
  restoreOptimisticallyDismissedApproval: (
    snapshot: OptimisticApprovalDismissSnapshot | null,
  ) => boolean;
  /** 登记排队/插入消息的本窗口草稿快照（保留行内芯片 markup 与附件载荷，供撤回编辑无损还原）。 */
  rememberDeliveryDraft: (
    sessionId: string,
    id: string,
    draft: {
      readonly text: string;
      readonly markup?: string;
      readonly attachments?: readonly TurnAttachmentInput[];
    },
  ) => void;
  /** 单项消息管理动作（撤回 / 确认已知晓），权威校验由 Daemon 裁决。 */
  resolveDelivery: (sessionId: string, id: string, action: 'acknowledge' | 'withdraw') => Promise<string>;
  /** 撤回单条待发消息并一并返回原文、本窗口保留的富文本 markup 与后端返还的完整附件载荷。 */
  withdrawDelivery: (
    sessionId: string,
    id: string,
  ) => Promise<{
    readonly text: string;
    readonly markup?: string;
    readonly attachments: readonly TurnAttachmentInput[];
  }>;
  /** 恢复已暂停的远端服务端待发队列（BUG 0096）。 */
  resumeRemoteQueue: (sessionId?: string) => Promise<void>;
  /** 暂停远端服务端待发队列（BUG 0106）。 */
  pauseRemoteQueue: (sessionId?: string) => Promise<void>;
  /** 将指定远端待发消息置顶至队首（BUG 0106）。 */
  promoteRemoteDelivery: (sessionId: string, id: string) => Promise<void>;
  /** 由 Daemon 权威编排立即派发指定远端待发消息（必要时由 Daemon 自动中断当前轮次，BUG 0106）。 */
  dispatchRemoteDeliveryNow: (sessionId: string, id: string) => Promise<void>;
  /** 将指定远端排队消息不中断当前任务地直接插入当前运行轮（BUG 0138）。 */
  insertRemoteDeliveryNow: (sessionId: string, id: string) => Promise<void>;
  /** 按 `clientCmdId` 查询指定幂等指令在 Daemon 侧的权威受理与执行结果（BUG 0106）。 */
  getCommandResult: (
    sessionId: string,
    clientCmdId: string,
  ) => Promise<GetSessionCommandResultResponse__Output | null>;
  /**
   * 立即在前端时间线写入或原位绑定乐观用户消息占位（`turnId` 缺省时分配本地临时 ID `optimistic-turn-<clientCmdId>`）；
   * 收到 Daemon ACK 后可再次调用传入真实 `turnId` 完成原位绑定，收到下行 `UserTurnCommittedEvent` 或快照刷新时自动无痕去重收敛。
   */
  recordOptimisticUserTurn: (params: {
    readonly sessionId: string;
    readonly turnId?: string;
    readonly clientCmdId: string;
    readonly prompt: string;
    readonly mentions?: readonly string[];
    readonly attachments?: readonly TurnAttachmentInput[];
  }) => void;
  /**
   * 当后台异步发送最终被 Daemon 拒绝、超时对账确认未落库，或被 Daemon 裁定转入队列（`QUEUED`/`STEERING`）时，
   * 按 `clientCmdId` 精准撤回尚未由服务端接管的本地乐观用户消息占位并恢复会话空闲态。
   */
  rollbackOptimisticUserTurn: (
    sessionId: string,
    clientCmdId: string,
    options?: { readonly preserveDecisionCleared?: boolean },
  ) => void;
  /**
   * 依据当前视图时间线重新校准指定会话的待决策态（如用户从队列撤回或清空先前排队的问答回复后，
   * 同步恢复侧栏与视图中的 `waitingForDecision` 状态）。
   */
  reconcilePendingDecisionFromView: (sessionId: string) => void;
  /** 标记指定会话中的非阻塞 AskQuestion 已提交回答（跨会话切换保持抑制，直至服务端确认送达或失败回滚）。 */
  markQuestionReplySubmitted: (sessionId: string, toolCallId: string) => void;
  /** 撤销指定会话中的非阻塞 AskQuestion 已提交标记（提交失败或撤回排队回复时恢复卡片）。 */
  unmarkQuestionReplySubmitted: (sessionId: string, toolCallId: string) => void;
  /** 记录进入服务端待发队列的非阻塞问答回复映射（`deliveryId -> toolCallId`），用于撤回/拒收/清空时精准恢复卡片。 */
  trackQueuedQuestionReply: (sessionId: string, deliveryId: string, toolCallId: string) => void;
  /** 释放指定会话中一条或全部排队的非阻塞问答回复，并重新校准待决策态。 */
  releaseQueuedQuestionReply: (sessionId: string, deliveryId?: string) => void;
  /** 显式清空全部待发消息并返回被移除的文本与后端返还的原始附件载荷。 */
  clearRemoteQueue: (
    sessionId?: string,
  ) => Promise<{ steering: string[]; followUp: string[]; attachments: TurnAttachmentInput[] } | null>;
  /** 撤销已预约的本轮结束后自动归档承诺（经 `SendSessionCommand.cancelPendingArchive` 下发，`design/0042`）。 */
  cancelPendingArchive: (
    sessionId?: string,
  ) => Promise<SendSessionCommandResponse__Output | null>;
  /** 从指定历史位置分叉平行顶层对话，并自动切换激活至新分叉会话。 */
  forkFromSession: (req: ForkSessionInput) => Promise<ForkSessionResponse__Output>;
  /** 原位无损回退指定会话轮次（Inclusive），自动将撤回轮用户输入写入待消费草稿槽位。 */
  rollbackSession: (req: RollbackSessionInput) => Promise<RollbackSessionResponse__Output>;
  /** 原位无损恢复最近一次回退的对话轮次。 */
  redoSession: (req: RedoSessionInput) => Promise<RedoSessionResponse__Output>;
  /** 读取并一次性清除指定分叉或回退会话的预填草稿文本。 */
  consumeForkDraftPrompt: (sessionId: string) => string | undefined;
  /**
   * 将流式下行帧写入 20ms 合流批处理器；非当前激活会话/节点的帧将被自动丢弃。
   */
  enqueueSessionFrame: (frame: SessionServerFrame__Output & { readonly nodeId?: string }) => void;
  /** {@link enqueueSessionFrame} 的多节点语义别名。 */
  applySessionFrame: (frame: SessionServerFrame__Output & { readonly nodeId?: string }) => void;
  /** 批量将同一批会话帧归约合并到当前视图状态并同步更新待审批计数。 */
  applyBatchedFrames: (frames: readonly SessionServerFrame__Output[]) => void;
  /** 立即冲刷批处理器中尚未提交的挂起流式帧（在切会话或应用快照前调用）。 */
  flushPendingFrames: () => void;
  /**
   * 应用断流/重连后的全量快照补偿，清除挂起增量队列并显示恢复提示横幅。
   */
  applySnapshotRefresh: (payload: SessionSnapshotRefreshEvent & { readonly nodeId?: string }) => void;
  /** 关闭断流/重连快照提示横幅。 */
  dismissStreamGapNotice: () => void;
  /**
   * 处理全局通知帧（`sessionChanged`、`approvalPending`、`approvalResolved`）。
   */
  handleNotice: (frame: NoticeFrame__Output & { readonly nodeId?: string }) => void;
  /** {@link handleNotice} 的多节点语义别名。 */
  applyNotice: (frame: NoticeFrame__Output & { readonly nodeId?: string }) => void;
  /**
   * 处理守护进程纯内存瞬时回调补充帧（如长耗时编辑流式行数与片段预览，不落盘）。
   */
  handleCallbackFrame: (frame: CallbackFrame__Output & { readonly nodeId?: string }) => void;
  /**
   * 处理主进程或 Web 流中心转发的非取消类流异常事件；若作用于当前激活会话则同步更新 `view.lastError`。
   */
  handleStreamError: (info: StreamErrorEvent & { readonly nodeId?: string }) => void;
  /** 主动关闭或清除当前激活会话视图中的瞬时连接/同步错误提示（`view.lastError`）。 */
  dismissLastError: () => void;
  /** 单节点断连时仅清理该节点的会话、子会话与审批状态（完整保留其他在线节点）。 */
  resetNode: (nodeId: string) => void;
  /** 销毁流式批处理器并将所有会话列表、视图与计数状态重置为初始空值。 */
  reset: () => void;
  /** 供桥接层读取的活跃会话复合键类型别名占位（非运行时字段）。 */
  readonly _activeKeyShape?: ActiveSessionKey;
}

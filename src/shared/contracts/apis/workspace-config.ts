/**
 * `[Shared]` 工作区服务、脱敏配置服务与主进程推送事件订阅接口契约。
 *
 * @remarks
 * 本模块仅包含 TypeScript 接口定义，运行于 `[Shared]` 共享层。
 */

import type { IPC_EVENTS, IPC_INVOKE } from '../channels';
import type {
  ConnectionState,
  GetConfigSummaryResponse__Output,
  GetDiagnosticsResponse__Output,
  GetGitStatusResponse__Output,
  GetIdentityResponse__Output,
  MentionCandidate__Output,
  NoticeFrame__Output,
  SerializedBackgroundFrame,
  SessionServerFrame__Output,
  SessionSnapshotRefreshEvent,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  WorktreeInfo__Output,
} from '../../types/index';

// ==============================
// 工作区查询接口契约
// ==============================

/**
 * 对应 `verdor.core.v1.WorkspaceService` 的工作区检索、Git 与命令列表接口。
 */
export interface WorkspaceDesktopApi {
  /**
   * 检索工作区中的文件或目录，为 `@` 引用输入提供候选项。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.workspaceCompleteMention}。
   * @param workspaceRoot - 工作区根目录绝对路径
   * @param query - 用户输入的匹配关键字
   * @param limit - 最大返回条数，主进程默认 `20`
   * @returns 按相关性排序的引用候选列表
   */
  completeMention(
    workspaceRoot: string,
    query: string,
    limit?: number,
  ): Promise<MentionCandidate__Output[]>;

  /**
   * 获取指定工作区的 Git 仓库分支、超前/落后提交与文件变更状态。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.workspaceGetGitStatus}。
   * @param workspaceRoot - 工作区根目录绝对路径
   * @returns Git 状态摘要及变更文件列表
   */
  getGitStatus(workspaceRoot: string): Promise<GetGitStatusResponse__Output>;

  /**
   * 列出指定工作区所属仓库的全部 Git Worktree。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.workspaceListWorktrees}。
   * @param workspaceRoot - 工作区根目录绝对路径
   * @returns Worktree 描述信息列表
   */
  listWorktrees(workspaceRoot: string): Promise<WorktreeInfo__Output[]>;

  /**
   * 列出指定工作区下已加载或可发现的 Agent 技能（Skill）清单。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.workspaceListSkills}。
   * @param workspaceRoot - 工作区根目录绝对路径
   * @returns 技能元信息列表
   */
  listSkills(workspaceRoot: string): Promise<SkillInfo__Output[]>;

  /**
   * 列出指定会话上下文内可用的斜杠命令（Slash Command）清单。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.workspaceListCommands}。
   * @param sessionId - 目标会话 ID
   * @returns 斜杠命令元信息列表
   */
  listCommands(sessionId: string): Promise<SlashCommandInfo__Output[]>;
}

// ==============================
// 脱敏配置与诊断接口契约
// ==============================

/**
 * 对应 `verdor.core.v1.ConfigService` 的脱敏配置、节点身份与诊断检查接口。
 */
export interface ConfigDesktopApi {
  /**
   * 获取守护进程严格脱敏后的全局配置摘要（不含任何明文密钥或令牌）。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.configGetSummary}。
   * @returns 脱敏配置摘要响应
   */
  getConfigSummary(): Promise<GetConfigSummaryResponse__Output>;

  /**
   * 获取守护进程节点的身份标识、主机哈希与 TLS/Noise 公钥指纹。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.configGetIdentity}。
   * @returns 节点身份与公钥指纹摘要
   */
  getIdentity(): Promise<GetIdentityResponse__Output>;

  /**
   * 获取守护进程运行路径、数据库连通性与全局指令文件加载诊断信息。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.configGetDiagnostics}。
   * @returns 节点诊断检查响应
   */
  getDiagnostics(): Promise<GetDiagnosticsResponse__Output>;
}

// ==============================
// 主进程推送事件订阅接口契约
// ==============================

/**
 * 渲染层订阅主进程单向广播事件的回调注册接口集合。
 *
 * @remarks
 * 所有方法均返回幂等注销函数 `() => void`，调用方必须在组件卸载或 `useEffect`
 * 清理阶段执行返回句柄以防止监听泄漏。
 */
export interface DesktopEventSubscriptions {
  /**
   * 订阅守护进程连接状态变化事件。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.connectionState}。
   * @param cb - 连接状态变更回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onConnectionState(cb: (state: ConnectionState) => void): () => void;

  /**
   * 订阅守护进程级轻量通知帧事件（心跳、会话/审批/后台任务及插件变更通知）。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.noticeFrame}。
   * @param cb - 收到通知帧时的回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onNotice(cb: (frame: NoticeFrame__Output) => void): () => void;

  /**
   * 订阅已监听会话的增量服务端事件帧。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.sessionFrame}；帧流在主进程或适配器层经过微批合并。
   * @param cb - 收到会话事件帧时的回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onSessionFrame(cb: (frame: SessionServerFrame__Output) => void): () => void;

  /**
   * 订阅因断流缺口或重连触发的会话全量快照刷新通知。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.sessionSnapshotRefresh}。
   * @param cb - 收到全量快照刷新载荷时的回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onSessionSnapshotRefresh(cb: (payload: SessionSnapshotRefreshEvent) => void): () => void;

  /**
   * 订阅后台任务与交互式 PTY 终端的状态及输出帧。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.backgroundFrame}。
   * @param cb - 收到序列化后台帧时的回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onBackgroundFrame(cb: (frame: SerializedBackgroundFrame) => void): () => void;
}

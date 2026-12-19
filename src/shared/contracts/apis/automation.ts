/**
 * `[Shared]` `AutomationService`（自动化计划、调度预览、运行历史与外部回调密钥管理）跨进程桥接契约（`design/0065`）。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，仅包含纯 TypeScript 接口定义，严禁引入 Electron/Node/DOM 运行时。
 * Electron 预加载脚本通过 `window.verdor.automation` 暴露 {@link AutomationAPI}，
 * 渲染层同构客户端 {@link VerdorClient} 同时暴露顶层 {@link AutomationAPI} 方法与 `automation` 命名空间。
 */

import type { IPC_INVOKE } from '../channels';
import type {
  AutomationRunDetailDto,
  AutomationScheduleDto,
  AutomationScheduleInputDto,
  CreateAutomationResultDto,
  DeleteAutomationInputDto,
  DeleteAutomationResultDto,
  ListAutomationRunsInputDto,
  ListAutomationRunsResultDto,
  ListAutomationsInputDto,
  ListAutomationsResultDto,
  PreviewAutomationScheduleInputDto,
  PreviewAutomationScheduleResultDto,
  RotateAutomationWebhookSecretInputDto,
  RotateAutomationWebhookSecretResultDto,
  RunAutomationInputDto,
  RunAutomationResultDto,
  UpdateAutomationInputDto,
} from '../../types/automation';

// ==============================
// 自动化服务跨进程与同构客户端契约
// ==============================

/**
 * 覆盖 `verdor.core.v1.AutomationService` 全部 10 个 RPC 方法的双运行时桥接接口。
 */
export interface AutomationAPI {
  /**
   * 列出当前节点已配置的全部自动化计划与节点级调度总控状态。
   * 对应通道 {@link IPC_INVOKE.automationList}。
   */
  listAutomations(req?: ListAutomationsInputDto): Promise<ListAutomationsResultDto>;

  /**
   * 按计划标识读取单条自动化计划详情。
   * 对应通道 {@link IPC_INVOKE.automationGet}。
   */
  getAutomation(scheduleId: string): Promise<AutomationScheduleDto>;

  /**
   * 新建自动化计划；外部回调类型仅在本次响应中返回一次性明文密钥。
   * 对应通道 {@link IPC_INVOKE.automationCreate}。
   */
  createAutomation(input: AutomationScheduleInputDto): Promise<CreateAutomationResultDto>;

  /**
   * 基于乐观并发版本更新已有自动化计划配置。
   * 对应通道 {@link IPC_INVOKE.automationUpdate}。
   */
  updateAutomation(req: UpdateAutomationInputDto): Promise<AutomationScheduleDto>;

  /**
   * 删除指定自动化计划。
   * 对应通道 {@link IPC_INVOKE.automationDelete}。
   */
  deleteAutomation(req: DeleteAutomationInputDto): Promise<DeleteAutomationResultDto>;

  /**
   * 服务端权威校验定时规则并预览未来 N 次触发时间与时区偏移。
   * 对应通道 {@link IPC_INVOKE.automationPreviewSchedule}。
   */
  previewAutomationSchedule(
    req: PreviewAutomationScheduleInputDto,
  ): Promise<PreviewAutomationScheduleResultDto>;

  /**
   * 立即手动触发一次自动化计划（携带幂等请求标识）。
   * 对应通道 {@link IPC_INVOKE.automationRun}。
   */
  runAutomation(req: RunAutomationInputDto): Promise<RunAutomationResultDto>;

  /**
   * 分页查询指定自动化计划的历史运行记录。
   * 对应通道 {@link IPC_INVOKE.automationListRuns}。
   */
  listAutomationRuns(req: ListAutomationRunsInputDto): Promise<ListAutomationRunsResultDto>;

  /**
   * 查询单次自动化运行的完整摘要与各次尝试明细。
   * 对应通道 {@link IPC_INVOKE.automationGetRun}。
   */
  getAutomationRun(runId: string): Promise<AutomationRunDetailDto>;

  /**
   * 轮换外部回调计划密钥；新明文密钥仅在本次响应中返回一次。
   * 对应通道 {@link IPC_INVOKE.automationRotateWebhookSecret}。
   */
  rotateAutomationWebhookSecret(
    req: RotateAutomationWebhookSecretInputDto,
  ): Promise<RotateAutomationWebhookSecretResultDto>;
}

/** 挂载于 `window.verdor.automation` 的桌面预加载桥接类型别名。 */
export type DesktopAutomationBridge = AutomationAPI;

/**
 * `[Main]` `AutomationService` 自动化计划 CRUD、调度预览与运行记录 gRPC 包装服务（`design/0065`、`design/0085`）。
 */

import type { AutomationScheduleInput as ProtoAutomationScheduleInput } from '../../../shared/gen/verdor/core/v1/AutomationScheduleInput';
import type { AutomationTimeRuleConfig as ProtoAutomationTimeRuleConfig } from '../../../shared/gen/verdor/core/v1/AutomationTimeRuleConfig';
import type { AutomationTriggerKind as ProtoAutomationTriggerKind } from '../../../shared/gen/verdor/core/v1/AutomationTriggerKind';
import {
  normalizeAutomationRunDetail,
  normalizeAutomationSchedule,
  normalizeCreateAutomationResult,
  normalizeListAutomationRunsResult,
  normalizeListAutomationsResult,
  normalizePreviewAutomationScheduleResult,
  normalizeRotateAutomationWebhookSecretResult,
  normalizeRunAutomationResult,
  toProtoAutomationScheduleInput,
  toProtoAutomationTimeRule,
  toProtoAutomationTriggerKind,
  type AutomationRunDetailDto,
  type AutomationScheduleDto,
  type AutomationScheduleInputDto,
  type CreateAutomationResultDto,
  type DeleteAutomationInputDto,
  type DeleteAutomationResultDto,
  type ListAutomationRunsInputDto,
  type ListAutomationRunsResultDto,
  type ListAutomationsInputDto,
  type ListAutomationsResultDto,
  type PreviewAutomationScheduleInputDto,
  type PreviewAutomationScheduleResultDto,
  type RotateAutomationWebhookSecretInputDto,
  type RotateAutomationWebhookSecretResultDto,
  type RunAutomationInputDto,
  type RunAutomationResultDto,
  type UpdateAutomationInputDto,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';

// ==============================
// 私有超时常量
// ==============================

const AUTOMATION_RPC_TIMEOUT_MS = 15_000;

// ==============================
// 导出自动化管理 RPC 包装器
// ==============================

/**
 * `[Main]` `verdor.core.v1.AutomationService` 主进程 RPC 包装器（`design/0065`）。
 *
 * @remarks
 * 覆盖全部 10 个一元 gRPC 方法，响应统一经 `src/shared/types/automation.ts` 归一化，
 * 错误经 {@link formatGrpcError} 保留 `[gRPC <STATUS>]` 前缀，供渲染层识别旧版后台 `UNIMPLEMENTED` 降级。
 */
export class AutomationRpcService {
  constructor(private readonly pool: GrpcClientPool) {}

  /** 列出当前节点的自动化计划列表与节点总控状态。 */
  public listAutomations(
    req?: ListAutomationsInputDto,
    nodeId?: string,
  ): Promise<ListAutomationsResultDto> {
    const conn = this.pool.require('AutomationService', nodeId);
    return new Promise((resolve, reject) => {
      conn.automation.listAutomations(
        {
          projectId: req?.projectId?.trim() ?? '',
          triggerKind: toProtoAutomationTriggerKind(req?.triggerKind) as ProtoAutomationTriggerKind,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(AUTOMATION_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeListAutomationsResult(res));
        },
      );
    });
  }

  /** 按计划标识读取单条自动化计划详情。 */
  public getAutomation(scheduleId: string, nodeId?: string): Promise<AutomationScheduleDto> {
    const conn = this.pool.require('AutomationService', nodeId);
    return new Promise((resolve, reject) => {
      conn.automation.getAutomation(
        { scheduleId: scheduleId.trim() },
        conn.buildMetadata(),
        conn.buildCallOptions(AUTOMATION_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.schedule) {
            reject(new Error('GetAutomation 返回空计划详情'));
            return;
          }
          resolve(normalizeAutomationSchedule(res.schedule));
        },
      );
    });
  }

  /** 新建自动化计划（Webhook 触发类型仅此次返回一次性明文密钥）。 */
  public createAutomation(
    input: AutomationScheduleInputDto,
    nodeId?: string,
  ): Promise<CreateAutomationResultDto> {
    const conn = this.pool.require('AutomationService', nodeId);
    return new Promise((resolve, reject) => {
      conn.automation.createAutomation(
        {
          input: toProtoAutomationScheduleInput(input) as ProtoAutomationScheduleInput,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(AUTOMATION_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.schedule) {
            reject(new Error('CreateAutomation 返回空计划结果'));
            return;
          }
          resolve(normalizeCreateAutomationResult(res));
        },
      );
    });
  }

  /** 按乐观并发版本更新已有自动化计划。 */
  public updateAutomation(
    req: UpdateAutomationInputDto,
    nodeId?: string,
  ): Promise<AutomationScheduleDto> {
    const conn = this.pool.require('AutomationService', nodeId);
    return new Promise((resolve, reject) => {
      conn.automation.updateAutomation(
        {
          scheduleId: req.scheduleId.trim(),
          expectedRevision: String(req.expectedRevision ?? 0),
          input: toProtoAutomationScheduleInput(req.input) as ProtoAutomationScheduleInput,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(AUTOMATION_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.schedule) {
            reject(new Error('UpdateAutomation 返回空计划结果'));
            return;
          }
          resolve(normalizeAutomationSchedule(res.schedule));
        },
      );
    });
  }

  /** 删除指定自动化计划。 */
  public deleteAutomation(
    req: DeleteAutomationInputDto,
    nodeId?: string,
  ): Promise<DeleteAutomationResultDto> {
    const conn = this.pool.require('AutomationService', nodeId);
    return new Promise((resolve, reject) => {
      conn.automation.deleteAutomation(
        {
          scheduleId: req.scheduleId.trim(),
          expectedRevision: String(req.expectedRevision ?? 0),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(AUTOMATION_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            deleted: Boolean(res?.deleted),
            scheduleId: String(res?.scheduleId ?? req.scheduleId),
          });
        },
      );
    });
  }

  /** 校验定时规则并由服务端权威计算未来触发时间与时区偏移。 */
  public previewAutomationSchedule(
    req: PreviewAutomationScheduleInputDto,
    nodeId?: string,
  ): Promise<PreviewAutomationScheduleResultDto> {
    const conn = this.pool.require('AutomationService', nodeId);
    return new Promise((resolve, reject) => {
      conn.automation.previewAutomationSchedule(
        {
          timeRule: toProtoAutomationTimeRule(req.timeRule) as ProtoAutomationTimeRuleConfig,
          count: Math.max(1, Math.min(10, Math.round(req.count ?? 3))),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(AUTOMATION_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizePreviewAutomationScheduleResult(res));
        },
      );
    });
  }

  /** 立即手动触发一次自动化计划。 */
  public runAutomation(
    req: RunAutomationInputDto,
    nodeId?: string,
  ): Promise<RunAutomationResultDto> {
    const conn = this.pool.require('AutomationService', nodeId);
    return new Promise((resolve, reject) => {
      conn.automation.runAutomation(
        {
          scheduleId: req.scheduleId.trim(),
          requestId: req.requestId.trim(),
          expectedRevision: String(req.expectedRevision ?? 0),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(AUTOMATION_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeRunAutomationResult(res));
        },
      );
    });
  }

  /** 分页列举指定自动化计划的运行记录。 */
  public listAutomationRuns(
    req: ListAutomationRunsInputDto,
    nodeId?: string,
  ): Promise<ListAutomationRunsResultDto> {
    const conn = this.pool.require('AutomationService', nodeId);
    return new Promise((resolve, reject) => {
      conn.automation.listAutomationRuns(
        {
          scheduleId: req.scheduleId.trim(),
          limit: Math.max(1, Math.min(100, Math.round(req.limit ?? 30))),
          cursor: req.cursor?.trim() ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(AUTOMATION_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeListAutomationRunsResult(res));
        },
      );
    });
  }

  /** 读取单次自动化运行的完整摘要与各次尝试明细。 */
  public getAutomationRun(runId: string, nodeId?: string): Promise<AutomationRunDetailDto> {
    const conn = this.pool.require('AutomationService', nodeId);
    return new Promise((resolve, reject) => {
      conn.automation.getAutomationRun(
        { runId: runId.trim() },
        conn.buildMetadata(),
        conn.buildCallOptions(AUTOMATION_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeAutomationRunDetail(res));
        },
      );
    });
  }

  /** 轮换外部回调计划的一次性密钥。 */
  public rotateAutomationWebhookSecret(
    req: RotateAutomationWebhookSecretInputDto,
    nodeId?: string,
  ): Promise<RotateAutomationWebhookSecretResultDto> {
    const conn = this.pool.require('AutomationService', nodeId);
    return new Promise((resolve, reject) => {
      conn.automation.rotateAutomationWebhookSecret(
        {
          scheduleId: req.scheduleId.trim(),
          expectedRevision: String(req.expectedRevision ?? 0),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(AUTOMATION_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.schedule) {
            reject(new Error('RotateAutomationWebhookSecret 返回空计划结果'));
            return;
          }
          resolve(normalizeRotateAutomationWebhookSecretResult(res));
        },
      );
    });
  }
}

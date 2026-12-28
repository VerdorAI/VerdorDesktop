/**
 * `[Shared]` Verdor 自动化计划、触发规则与运行/尝试记录共享 DTO 契约（`design/0065`）。
 *
 * @packageDocumentation
 */

/** 自动化计划触发来源类型（定时 / 手动 / Git 分支 / Webhook）。 */
export type AutomationTriggerKindDto = 'time' | 'manual' | 'git' | 'webhook';

/** 定时触发规则子类型（单次指定时刻 / 固定间隔 / Cron 表达式）。 */
export type AutomationTimeRuleKindDto = 'at' | 'every' | 'cron';

/** 自动化触发执行时的会话承载模式（每次新建会话 / 复用目标会话）。 */
export type AutomationSessionModeDto = 'new_session' | 'existing_session';

/** 单次自动化运行记录的生命周期状态枚举。 */
export type AutomationRunStateDto =
  | 'claimed'
  | 'dispatching'
  | 'running'
  | 'retry_wait'
  | 'unknown'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'skipped'
  | 'missed';

/** 定时触发规则配置载荷。 */
export interface AutomationTimeRuleDto {
  kind: AutomationTimeRuleKindDto;
  atUnixMs: number;
  everySeconds: number;
  cronExpr: string;
  timezone: string;
}

/** Git 分支提交触发配置载荷。 */
export interface AutomationGitTriggerDto {
  repoId: string;
  branch: string;
  lastSeenOid?: string;
}

/** 外部 Webhook 脱敏触发配置载荷（仅返回掩码提示，不含密钥明文）。 */
export interface AutomationWebhookTriggerDto {
  secretConfigured: boolean;
  secretHint: string;
  endpointPath: string;
  secretRotatedUnixMs: number;
}

/** 单次自动化运行摘要记录。 */
export interface AutomationRunSummaryDto {
  runId: string;
  scheduleId: string;
  scheduleRevision: number;
  source: AutomationTriggerKindDto;
  triggerKey: string;
  scheduledUnixMs: number;
  triggeredUnixMs: number;
  state: AutomationRunStateDto;
  reasonCode: string;
  reasonMessage: string;
  sessionId: string;
  turnId: string;
  attemptNo: number;
  maxRetries: number;
  retryUnixMs: number;
  startedUnixMs: number;
  finishedUnixMs: number;
  durationMs: number;
}

/** 单次运行中某一次重试尝试的明细记录。 */
export interface AutomationAttemptRecordDto {
  runId: string;
  attemptNo: number;
  clientCmdId: string;
  turnId: string;
  state: string;
  reasonCode: string;
  reasonMessage: string;
  startedUnixMs: number;
  finishedUnixMs: number;
  durationMs: number;
}

/** 自动化运行详情（主摘要与全部重试尝试记录）。 */
export interface AutomationRunDetailDto {
  run: AutomationRunSummaryDto;
  attempts: AutomationAttemptRecordDto[];
}

/** 单条持久化自动化计划完整只读视图 DTO。 */
export interface AutomationScheduleDto {
  scheduleId: string;
  revision: number;
  enabled: boolean;
  title: string;
  triggerKind: AutomationTriggerKindDto;
  timeRule?: AutomationTimeRuleDto;
  gitTrigger?: AutomationGitTriggerDto;
  webhookTrigger?: AutomationWebhookTriggerDto;
  anchorUnixMs: number;
  nextUnixMs: number;
  sessionMode: AutomationSessionModeDto;
  targetSessionId: string;
  projectId: string;
  workspaceRoot: string;
  harnessKind: string;
  providerId: string;
  accountId: string;
  modelProvider: string;
  modelId: string;
  instructionText: string;
  maxRetries: number;
  busyPolicy: string;
  upcomingUnixMs: number[];
  createdUnixMs: number;
  updatedUnixMs: number;
  latestRun?: AutomationRunSummaryDto;
}

/** 创建或更新自动化计划时提交的输入配置载荷。 */
export interface AutomationScheduleInputDto {
  title: string;
  enabled: boolean;
  triggerKind: AutomationTriggerKindDto;
  timeRule?: AutomationTimeRuleDto;
  gitTrigger?: AutomationGitTriggerDto;
  sessionMode: AutomationSessionModeDto;
  targetSessionId?: string;
  projectId?: string;
  workspaceRoot?: string;
  harnessKind?: string;
  providerId?: string;
  accountId?: string;
  modelProvider?: string;
  modelId?: string;
  instructionText: string;
  maxRetries?: number;
  busyPolicy?: string;
}

/** 查询自动化计划列表的过滤条件入参。 */
export interface ListAutomationsInputDto {
  projectId?: string;
  triggerKind?: AutomationTriggerKindDto;
}

/** 查询自动化计划列表的响应结果与节点级调度并发配额摘要。 */
export interface ListAutomationsResultDto {
  schedules: AutomationScheduleDto[];
  automationEnabled: boolean;
  webhookEnabled: boolean;
  webhookListenAddr: string;
  activeRunCount: number;
  maxConcurrentRuns: number;
}

/** 创建自动化计划成功后的响应载荷（Webhook 模式一次性返回初始密钥明文）。 */
export interface CreateAutomationResultDto {
  schedule: AutomationScheduleDto;
  webhookSecret?: string;
}

/** 乐观锁更新既有自动化计划的请求载荷。 */
export interface UpdateAutomationInputDto {
  scheduleId: string;
  expectedRevision: number;
  input: AutomationScheduleInputDto;
}

/** 乐观锁删除自动化计划的请求载荷。 */
export interface DeleteAutomationInputDto {
  scheduleId: string;
  expectedRevision: number;
}

/** 预览定时规则未来若干次触发时间的请求载荷。 */
export interface PreviewAutomationScheduleInputDto {
  timeRule: AutomationTimeRuleDto;
  count?: number;
}

/** 定时规则语法校验与未来触发时间预览结果。 */
export interface PreviewAutomationScheduleResultDto {
  valid: boolean;
  errorMessage?: string;
  upcomingUnixMs: number[];
  timezoneOffsets: string[];
}

/** 手动立即触发单条自动化计划的幂等请求载荷。 */
export interface RunAutomationInputDto {
  scheduleId: string;
  requestId: string;
  expectedRevision?: number;
}

/** 手动触发自动化计划的响应载荷（含幂等去重标记）。 */
export interface RunAutomationResultDto {
  run: AutomationRunSummaryDto;
  deduplicated: boolean;
}

/** 分页查询单条自动化计划历史运行记录的请求载荷。 */
export interface ListAutomationRunsInputDto {
  scheduleId: string;
  limit?: number;
  cursor?: string;
}

/** 分页查询自动化运行记录的响应结果。 */
export interface ListAutomationRunsResultDto {
  runs: AutomationRunSummaryDto[];
  nextCursor: string;
}

/** 轮换 Webhook 签名密钥的乐观锁请求载荷。 */
export interface RotateAutomationWebhookSecretInputDto {
  scheduleId: string;
  expectedRevision: number;
}

/** 轮换 Webhook 密钥成功后的响应（一次性返回新密钥明文）。 */
export interface RotateAutomationWebhookSecretResultDto {
  schedule: AutomationScheduleDto;
  webhookSecret: string;
}

/** 服务端经 `NoticeService` 广播的自动化计划或运行态变更通知载荷。 */
export interface AutomationChangedNoticeDto {
  scheduleId: string;
  runId: string;
  action: string;
  revision: number;
  state: string;
}

/** 删除自动化计划成功后的回执载荷。 */
export interface DeleteAutomationResultDto {
  deleted: boolean;
  scheduleId: string;
}

// ==============================
// 协议枚举与响应防御性归一化（兼容 gRPC 与 Connect-Web Proto3 JSON）
// ==============================

function toSafeNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function toSafeNumberList(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => toSafeNumber(item, 0)).filter((n) => n > 0);
}

function toSafeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item ?? ''));
}

/** 将 Proto 枚举字符串或数字归一化为触发类型 DTO。 */
export function normalizeAutomationTriggerKind(raw: unknown): AutomationTriggerKindDto {
  if (raw === 1) return 'time';
  if (raw === 2) return 'manual';
  if (raw === 3) return 'git';
  if (raw === 4) return 'webhook';
  const norm = String(raw ?? '').trim().toLowerCase();
  if (norm === 'time' || norm === 'automation_trigger_kind_time' || norm === '1') return 'time';
  if (norm === 'manual' || norm === 'automation_trigger_kind_manual' || norm === '2') return 'manual';
  if (norm === 'git' || norm === 'automation_trigger_kind_git' || norm === '3') return 'git';
  if (norm === 'webhook' || norm === 'automation_trigger_kind_webhook' || norm === '4') return 'webhook';
  return 'manual';
}

/** 将触发类型 DTO 编码为 Proto 枚举字符串。 */
export function toProtoAutomationTriggerKind(kind?: AutomationTriggerKindDto | null): string {
  switch (kind) {
    case 'time':
      return 'AUTOMATION_TRIGGER_KIND_TIME';
    case 'manual':
      return 'AUTOMATION_TRIGGER_KIND_MANUAL';
    case 'git':
      return 'AUTOMATION_TRIGGER_KIND_GIT';
    case 'webhook':
      return 'AUTOMATION_TRIGGER_KIND_WEBHOOK';
    default:
      return 'AUTOMATION_TRIGGER_KIND_UNSPECIFIED';
  }
}

/** 将 Proto 枚举字符串或数字归一化为时间规则类型 DTO。 */
export function normalizeAutomationTimeRuleKind(raw: unknown): AutomationTimeRuleKindDto {
  if (raw === 1) return 'at';
  if (raw === 2) return 'every';
  if (raw === 3) return 'cron';
  const norm = String(raw ?? '').trim().toLowerCase();
  if (norm === 'at' || norm === 'automation_time_rule_kind_at' || norm === '1') return 'at';
  if (norm === 'every' || norm === 'automation_time_rule_kind_every' || norm === '2') return 'every';
  if (norm === 'cron' || norm === 'automation_time_rule_kind_cron' || norm === '3') return 'cron';
  return 'every';
}

/** 将时间规则类型 DTO 编码为 Proto 枚举字符串。 */
export function toProtoAutomationTimeRuleKind(kind?: AutomationTimeRuleKindDto | null): string {
  switch (kind) {
    case 'at':
      return 'AUTOMATION_TIME_RULE_KIND_AT';
    case 'every':
      return 'AUTOMATION_TIME_RULE_KIND_EVERY';
    case 'cron':
      return 'AUTOMATION_TIME_RULE_KIND_CRON';
    default:
      return 'AUTOMATION_TIME_RULE_KIND_UNSPECIFIED';
  }
}

/** 将 Proto 枚举字符串或数字归一化为会话模式 DTO。 */
export function normalizeAutomationSessionMode(raw: unknown): AutomationSessionModeDto {
  if (raw === 2) return 'existing_session';
  const norm = String(raw ?? '').trim().toLowerCase();
  if (
    norm === 'existing_session' ||
    norm === 'automation_session_mode_existing_session' ||
    norm === '2'
  ) {
    return 'existing_session';
  }
  return 'new_session';
}

/** 将会话模式 DTO 编码为 Proto 枚举字符串。 */
export function toProtoAutomationSessionMode(mode?: AutomationSessionModeDto | null): string {
  switch (mode) {
    case 'existing_session':
      return 'AUTOMATION_SESSION_MODE_EXISTING_SESSION';
    case 'new_session':
      return 'AUTOMATION_SESSION_MODE_NEW_SESSION';
    default:
      return 'AUTOMATION_SESSION_MODE_UNSPECIFIED';
  }
}

/** 将 Proto 枚举字符串或数字归一化为运行状态 DTO。 */
export function normalizeAutomationRunState(raw: unknown): AutomationRunStateDto {
  if (raw === 1) return 'claimed';
  if (raw === 2) return 'dispatching';
  if (raw === 3) return 'running';
  if (raw === 4) return 'retry_wait';
  if (raw === 5) return 'unknown';
  if (raw === 6) return 'succeeded';
  if (raw === 7) return 'failed';
  if (raw === 8) return 'cancelled';
  if (raw === 9) return 'skipped';
  if (raw === 10) return 'missed';
  const norm = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^automation_run_state_/, '');
  switch (norm) {
    case 'claimed':
    case '1':
      return 'claimed';
    case 'dispatching':
    case '2':
      return 'dispatching';
    case 'running':
    case '3':
      return 'running';
    case 'retry_wait':
    case '4':
      return 'retry_wait';
    case 'succeeded':
    case '6':
      return 'succeeded';
    case 'failed':
    case '7':
      return 'failed';
    case 'cancelled':
    case '8':
      return 'cancelled';
    case 'skipped':
    case '9':
      return 'skipped';
    case 'missed':
    case '10':
      return 'missed';
    default:
      return 'unknown';
  }
}

/** 将 HarnessKind 字符串归一化为合法 Proto 枚举值。 */
export function toProtoAutomationHarnessKind(raw?: string | null): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return 'HARNESS_KIND_UNSPECIFIED';
  if (trimmed.startsWith('HARNESS_KIND_')) return trimmed;
  switch (trimmed.toLowerCase()) {
    case 'bamboo':
      return 'HARNESS_KIND_BAMBOO';
    case 'acp':
      return 'HARNESS_KIND_ACP';
    case 'antigravity':
      return 'HARNESS_KIND_ANTIGRAVITY';
    case 'pi':
      return 'HARNESS_KIND_PI';
    case 'claude_code':
    case 'claude-code':
    case 'claude':
      return 'HARNESS_KIND_CLAUDE_CODE';
    case 'codex':
      return 'HARNESS_KIND_CODEX';
    default:
      return 'HARNESS_KIND_UNSPECIFIED';
  }
}

/** 归一化定时规则配置。 */
export function normalizeAutomationTimeRule(raw: unknown): AutomationTimeRuleDto | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  const rawKind = rec.kind;
  if (
    rawKind === undefined &&
    rec.atUnixMs === undefined &&
    rec.at_unix_ms === undefined &&
    rec.everySeconds === undefined &&
    rec.every_seconds === undefined &&
    rec.cronExpr === undefined &&
    rec.cron_expr === undefined
  ) {
    return undefined;
  }
  return {
    kind: normalizeAutomationTimeRuleKind(rawKind),
    atUnixMs: toSafeNumber(rec.atUnixMs ?? rec.at_unix_ms, 0),
    everySeconds: toSafeNumber(rec.everySeconds ?? rec.every_seconds, 0),
    cronExpr: String(rec.cronExpr ?? rec.cron_expr ?? ''),
    timezone: String(rec.timezone ?? ''),
  };
}

/** 归一化代码分支触发配置。 */
export function normalizeAutomationGitTrigger(raw: unknown): AutomationGitTriggerDto | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  const repoId = String(rec.repoId ?? rec.repo_id ?? '');
  const branch = String(rec.branch ?? '');
  const lastSeenOid = String(rec.lastSeenOid ?? rec.last_seen_oid ?? '');
  if (!repoId && !branch && !lastSeenOid) return undefined;
  return {
    repoId,
    branch,
    ...(lastSeenOid ? { lastSeenOid } : {}),
  };
}

/** 归一化外部回调（Webhook）脱敏触发配置。 */
export function normalizeAutomationWebhookTrigger(
  raw: unknown,
): AutomationWebhookTriggerDto | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  return {
    secretConfigured: Boolean(rec.secretConfigured ?? rec.secret_configured),
    secretHint: String(rec.secretHint ?? rec.secret_hint ?? ''),
    endpointPath: String(rec.endpointPath ?? rec.endpoint_path ?? ''),
    secretRotatedUnixMs: toSafeNumber(rec.secretRotatedUnixMs ?? rec.secret_rotated_unix_ms, 0),
  };
}

/** 归一化单条自动化运行摘要。 */
export function normalizeAutomationRunSummary(raw: unknown): AutomationRunSummaryDto {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    runId: String(rec.runId ?? rec.run_id ?? ''),
    scheduleId: String(rec.scheduleId ?? rec.schedule_id ?? ''),
    scheduleRevision: toSafeNumber(rec.scheduleRevision ?? rec.schedule_revision, 0),
    source: normalizeAutomationTriggerKind(rec.source),
    triggerKey: String(rec.triggerKey ?? rec.trigger_key ?? ''),
    scheduledUnixMs: toSafeNumber(rec.scheduledUnixMs ?? rec.scheduled_unix_ms, 0),
    triggeredUnixMs: toSafeNumber(rec.triggeredUnixMs ?? rec.triggered_unix_ms, 0),
    state: normalizeAutomationRunState(rec.state),
    reasonCode: String(rec.reasonCode ?? rec.reason_code ?? ''),
    reasonMessage: String(rec.reasonMessage ?? rec.reason_message ?? ''),
    sessionId: String(rec.sessionId ?? rec.session_id ?? ''),
    turnId: String(rec.turnId ?? rec.turn_id ?? ''),
    attemptNo: toSafeNumber(rec.attemptNo ?? rec.attempt_no, 0),
    maxRetries: toSafeNumber(rec.maxRetries ?? rec.max_retries, 0),
    retryUnixMs: toSafeNumber(rec.retryUnixMs ?? rec.retry_unix_ms, 0),
    startedUnixMs: toSafeNumber(rec.startedUnixMs ?? rec.started_unix_ms, 0),
    finishedUnixMs: toSafeNumber(rec.finishedUnixMs ?? rec.finished_unix_ms, 0),
    durationMs: toSafeNumber(rec.durationMs ?? rec.duration_ms, 0),
  };
}

/** 归一化单条自动化执行尝试记录。 */
export function normalizeAutomationAttemptRecord(raw: unknown): AutomationAttemptRecordDto {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    runId: String(rec.runId ?? rec.run_id ?? ''),
    attemptNo: toSafeNumber(rec.attemptNo ?? rec.attempt_no, 0),
    clientCmdId: String(rec.clientCmdId ?? rec.client_cmd_id ?? ''),
    turnId: String(rec.turnId ?? rec.turn_id ?? ''),
    state: String(rec.state ?? ''),
    reasonCode: String(rec.reasonCode ?? rec.reason_code ?? ''),
    reasonMessage: String(rec.reasonMessage ?? rec.reason_message ?? ''),
    startedUnixMs: toSafeNumber(rec.startedUnixMs ?? rec.started_unix_ms, 0),
    finishedUnixMs: toSafeNumber(rec.finishedUnixMs ?? rec.finished_unix_ms, 0),
    durationMs: toSafeNumber(rec.durationMs ?? rec.duration_ms, 0),
  };
}

/** 归一化自动化运行详情与尝试列表。 */
export function normalizeAutomationRunDetail(raw: unknown): AutomationRunDetailDto {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const detail = (rec.detail && typeof rec.detail === 'object' ? rec.detail : rec) as Record<
    string,
    unknown
  >;
  return {
    run: normalizeAutomationRunSummary(detail.run),
    attempts: Array.isArray(detail.attempts)
      ? detail.attempts.map((item) => normalizeAutomationAttemptRecord(item))
      : [],
  };
}

/** 归一化单条自动化计划配置。 */
export function normalizeAutomationSchedule(raw: unknown): AutomationScheduleDto {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const latestRunRaw = rec.latestRun ?? rec.latest_run;
  const latestRun =
    latestRunRaw && typeof latestRunRaw === 'object'
      ? normalizeAutomationRunSummary(latestRunRaw)
      : undefined;
  return {
    scheduleId: String(rec.scheduleId ?? rec.schedule_id ?? ''),
    revision: toSafeNumber(rec.revision, 0),
    enabled: Boolean(rec.enabled),
    title: String(rec.title ?? ''),
    triggerKind: normalizeAutomationTriggerKind(rec.triggerKind ?? rec.trigger_kind),
    timeRule: normalizeAutomationTimeRule(rec.timeRule ?? rec.time_rule),
    gitTrigger: normalizeAutomationGitTrigger(rec.gitTrigger ?? rec.git_trigger),
    webhookTrigger: normalizeAutomationWebhookTrigger(rec.webhookTrigger ?? rec.webhook_trigger),
    anchorUnixMs: toSafeNumber(rec.anchorUnixMs ?? rec.anchor_unix_ms, 0),
    nextUnixMs: toSafeNumber(rec.nextUnixMs ?? rec.next_unix_ms, 0),
    sessionMode: normalizeAutomationSessionMode(rec.sessionMode ?? rec.session_mode),
    targetSessionId: String(rec.targetSessionId ?? rec.target_session_id ?? ''),
    projectId: String(rec.projectId ?? rec.project_id ?? ''),
    workspaceRoot: String(rec.workspaceRoot ?? rec.workspace_root ?? ''),
    harnessKind: String(rec.harnessKind ?? rec.harness_kind ?? ''),
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    accountId: String(rec.accountId ?? rec.account_id ?? ''),
    modelProvider: String(rec.modelProvider ?? rec.model_provider ?? ''),
    modelId: String(rec.modelId ?? rec.model_id ?? ''),
    instructionText: String(rec.instructionText ?? rec.instruction_text ?? ''),
    maxRetries: toSafeNumber(rec.maxRetries ?? rec.max_retries, 0),
    busyPolicy: String(rec.busyPolicy ?? rec.busy_policy ?? ''),
    upcomingUnixMs: toSafeNumberList(rec.upcomingUnixMs ?? rec.upcoming_unix_ms),
    createdUnixMs: toSafeNumber(rec.createdUnixMs ?? rec.created_unix_ms, 0),
    updatedUnixMs: toSafeNumber(rec.updatedUnixMs ?? rec.updated_unix_ms, 0),
    latestRun: latestRun && latestRun.runId ? latestRun : undefined,
  };
}

/** 归一化 `ListAutomationsResponse`。 */
export function normalizeListAutomationsResult(raw: unknown): ListAutomationsResultDto {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawSchedules = Array.isArray(rec.schedules) ? rec.schedules : [];
  return {
    schedules: rawSchedules.map((item) => normalizeAutomationSchedule(item)),
    automationEnabled: Boolean(rec.automationEnabled ?? rec.automation_enabled),
    webhookEnabled: Boolean(rec.webhookEnabled ?? rec.webhook_enabled),
    webhookListenAddr: String(rec.webhookListenAddr ?? rec.webhook_listen_addr ?? ''),
    activeRunCount: toSafeNumber(rec.activeRunCount ?? rec.active_run_count, 0),
    maxConcurrentRuns: toSafeNumber(rec.maxConcurrentRuns ?? rec.max_concurrent_runs, 2),
  };
}

/** 归一化 `CreateAutomationResponse`。 */
export function normalizeCreateAutomationResult(raw: unknown): CreateAutomationResultDto {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const secret = String(rec.webhookSecret ?? rec.webhook_secret ?? '');
  return {
    schedule: normalizeAutomationSchedule(rec.schedule),
    ...(secret ? { webhookSecret: secret } : {}),
  };
}

/** 归一化 `PreviewAutomationScheduleResponse`。 */
export function normalizePreviewAutomationScheduleResult(
  raw: unknown,
): PreviewAutomationScheduleResultDto {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const errMsg = String(rec.errorMessage ?? rec.error_message ?? '');
  return {
    valid: Boolean(rec.valid),
    ...(errMsg ? { errorMessage: errMsg } : {}),
    upcomingUnixMs: toSafeNumberList(rec.upcomingUnixMs ?? rec.upcoming_unix_ms),
    timezoneOffsets: toSafeStringList(rec.timezoneOffsets ?? rec.timezone_offsets),
  };
}

/** 归一化 `RunAutomationResponse`。 */
export function normalizeRunAutomationResult(raw: unknown): RunAutomationResultDto {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    run: normalizeAutomationRunSummary(rec.run),
    deduplicated: Boolean(rec.deduplicated),
  };
}

/** 归一化 `ListAutomationRunsResponse`。 */
export function normalizeListAutomationRunsResult(raw: unknown): ListAutomationRunsResultDto {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawRuns = Array.isArray(rec.runs) ? rec.runs : [];
  return {
    runs: rawRuns.map((item) => normalizeAutomationRunSummary(item)),
    nextCursor: String(rec.nextCursor ?? rec.next_cursor ?? ''),
  };
}

/** 归一化 `RotateAutomationWebhookSecretResponse`。 */
export function normalizeRotateAutomationWebhookSecretResult(
  raw: unknown,
): RotateAutomationWebhookSecretResultDto {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    schedule: normalizeAutomationSchedule(rec.schedule),
    webhookSecret: String(rec.webhookSecret ?? rec.webhook_secret ?? ''),
  };
}

/** 归一化 `AutomationChangedNotice`。 */
export function normalizeAutomationChangedNotice(raw: unknown): AutomationChangedNoticeDto {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    scheduleId: String(rec.scheduleId ?? rec.schedule_id ?? ''),
    runId: String(rec.runId ?? rec.run_id ?? ''),
    action: String(rec.action ?? ''),
    revision: toSafeNumber(rec.revision, 0),
    state: String(rec.state ?? ''),
  };
}

/** 将前端定时规则输入编码为 Proto 请求对象（同时兼容 gRPC 与 Connect-Web JSON）。 */
export function toProtoAutomationTimeRule(rule: AutomationTimeRuleDto): Record<string, unknown> {
  return {
    kind: toProtoAutomationTimeRuleKind(rule.kind),
    atUnixMs: String(Math.max(0, Math.round(rule.atUnixMs || 0))),
    everySeconds: String(Math.max(0, Math.round(rule.everySeconds || 0))),
    cronExpr: (rule.cronExpr ?? '').trim(),
    timezone: (rule.timezone ?? '').trim(),
  };
}

/** 将前端自动化计划输入编码为 Proto `AutomationScheduleInput` 请求对象。 */
export function toProtoAutomationScheduleInput(
  input: AutomationScheduleInputDto,
): Record<string, unknown> {
  return {
    title: input.title.trim(),
    enabled: Boolean(input.enabled),
    triggerKind: toProtoAutomationTriggerKind(input.triggerKind),
    ...(input.timeRule ? { timeRule: toProtoAutomationTimeRule(input.timeRule) } : {}),
    ...(input.gitTrigger
      ? {
          gitTrigger: {
            repoId: input.gitTrigger.repoId.trim(),
            branch: input.gitTrigger.branch.trim(),
            ...(input.gitTrigger.lastSeenOid ? { lastSeenOid: input.gitTrigger.lastSeenOid } : {}),
          },
        }
      : {}),
    sessionMode: toProtoAutomationSessionMode(input.sessionMode),
    targetSessionId: input.targetSessionId?.trim() ?? '',
    projectId: input.projectId?.trim() ?? '',
    workspaceRoot: input.workspaceRoot?.trim() ?? '',
    harnessKind: toProtoAutomationHarnessKind(input.harnessKind),
    providerId: input.providerId?.trim() ?? '',
    accountId: input.accountId?.trim() ?? '',
    modelProvider: input.modelProvider?.trim() ?? '',
    modelId: input.modelId?.trim() ?? '',
    instructionText: input.instructionText,
    maxRetries: Math.max(0, Math.min(5, Math.round(input.maxRetries ?? 0))),
    busyPolicy: input.busyPolicy?.trim() ?? '',
  };
}

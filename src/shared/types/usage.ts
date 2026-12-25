/**
 * `[Shared]` 智能体订阅配额、本地 SQLite 用量聚合与实时额度阈值预警 DTO 及归一化函数（`design/0056`）。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型定义与防御性归一化函数，零 Node/Electron/DOM 依赖，
 * 自动兼容 Proto3 JSON（Connect-Web）省略空数组、默认标量值（`false`/`0`/`""`）、
 * 字符串化 64 位整数（`int64`/`uint64`）以及枚举字符串/数字双形态（`incidents/0004`）。
 */

import type { HarnessAuthState__Output } from '../gen/verdor/core/v1/HarnessAuthState';
import type { HarnessKind__Output } from '../gen/verdor/core/v1/HarnessKind';
import type { UsageTimeRange__Output } from '../gen/verdor/core/v1/UsageTimeRange';

// ==============================
// 导出用量与配额领域枚举类型
// ==============================

/** 本地 SQLite 台账有界聚合时间范围键（支持今天、昨天、近 24 小时、近 7 天与近 30 天；移除无界全表「全部」以保障查询性能）。 */
export type UsageTimeRangeKey = 'today' | 'yesterday' | '24h' | '7d' | '30d';

/** 按时间跨度由短到长排列的全部有效有界时间范围键。 */
export const USAGE_TIME_RANGE_KEYS: readonly UsageTimeRangeKey[] = [
  'today',
  'yesterday',
  '24h',
  '7d',
  '30d',
];

/** 判断原始输入是否为合法的 {@link UsageTimeRangeKey}。 */
export function isUsageTimeRangeKey(raw: unknown): raw is UsageTimeRangeKey {
  return (
    raw === 'today' ||
    raw === 'yesterday' ||
    raw === '24h' ||
    raw === '7d' ||
    raw === '30d'
  );
}

/** 服务商订阅额度查询支持类别。 */
export type QuotaSupportKindDto = 'live_plan' | 'pay_as_you_go' | 'local_only' | 'unspecified';

/** 服务商配额快照抓取与新鲜度状态。 */
export type QuotaFetchStatusDto =
  | 'ok'
  | 'stale'
  | 'rate_limited'
  | 'auth_expired'
  | 'unavailable'
  | 'unsupported'
  | 'unspecified';

/** 配额窗口消耗节奏判定状态。 */
export type QuotaPacingStateDto = 'steady' | 'fast' | 'critical' | 'unspecified';

/** 侧栏与对话底栏消费的额度水位预警级别（`>= 75%` elevated、`>= 85%` warning、`>= 95%` critical）。 */
export type QuotaAlertLevel = 'elevated' | 'warning' | 'critical';

// ==============================
// 导出用量与配额 DTO 接口
// ==============================

/** 统一 Token 与估算费用计量结构。 */
export interface UsageMetricsDto {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly costUsd: number;
  readonly thoughtTokens: number;
}

/** 单个滑动或日历订阅限额窗口（如 5 小时窗口、7 天窗口或单模型分桶）。 */
export interface QuotaWindowDto {
  readonly windowId: string;
  readonly label: string;
  readonly scopeModel: string;
  readonly usedPercent: number;
  readonly windowDurationMins: number;
  readonly resetsAtUnixMs: number;
  readonly pacing: QuotaPacingStateDto;
  readonly isPrimary: boolean;
  readonly usedValue: number;
  readonly limitValue: number;
  readonly unit: string;
  /** 稳定模型分组 ID；仅经确认的账号公共窗口为空字符串。 */
  readonly groupId: string;
  /** 明确归属该窗口的模型 ID 或别名列表；未确认映射时为空数组。 */
  readonly applicableModelIds: readonly string[];
  /** 本窗口独立观测时间戳（Unix 毫秒），避免单窗补丁延长其他窗口有效期。 */
  readonly observedAtUnixMs: number;
}

/** 套餐外超额消费或赠送/预充余额信息。 */
export interface ExtraUsageInfoDto {
  readonly enabled: boolean;
  readonly usedAmount: number;
  readonly limitAmount: number;
  readonly currency: string;
  readonly remainingCredits: number;
}

/** 单个已登录智能体/服务商的脱敏订阅配额与本地消耗快照。 */
export interface ProviderQuotaSnapshotDto {
  readonly providerId: string;
  /** 归属账号 ID（`design/0068`，宿主机默认账号为 `'default'`）。 */
  readonly accountId: string;
  /** 归属账号展示别名（如 `'本机默认账号'`、`'工作账号'`）。 */
  readonly accountLabel: string;
  readonly harnessKind: HarnessKind__Output;
  readonly displayName: string;
  readonly iconKey: string;
  readonly authState: HarnessAuthState__Output;
  readonly supportKind: QuotaSupportKindDto;
  readonly fetchStatus: QuotaFetchStatusDto;
  readonly planLabel: string;
  readonly maskedAccount: string;
  /** 探针在脱敏前计算的 32 位小写十六进制不可逆匿名主体哈希（`design/0082` 跨设备配额环精确去重键；旧版 Daemon 或单测缺省时为空/未填）。 */
  readonly accountIdentityHash?: string;
  readonly windows: readonly QuotaWindowDto[];
  readonly extraUsage: ExtraUsageInfoDto | null;
  readonly dataSource: string;
  readonly fetchedAtUnixMs: number;
  readonly cooldownUntilUnixMs: number;
  readonly statusMessage: string;
  readonly diagnosticCode: string;
  readonly rangeLocalUsage: UsageMetricsDto;
  readonly rangeTurnCount: number;
  readonly rangeSessionCount: number;
  /**
   * 本次快照的窗口集合完整性标识：
   * `true` 为可核对的完整集合；`false` 为局部补丁或含丢弃坏窗；`null` 表示旧版 Daemon 缺席。
   */
  readonly windowsComplete: boolean | null;
}

/** 按自然日聚合的本地 Token 与估算费用时间桶。 */
export interface UsageDailyBucketDto {
  readonly dayKey: string;
  readonly total: UsageMetricsDto;
  readonly turnCount: number;
  readonly byProvider: Readonly<Record<string, UsageMetricsDto>>;
}

/** 按 `(providerId, modelId)` 聚合的模型用量排行条目。 */
export interface ModelUsageRowDto {
  readonly providerId: string;
  readonly providerDisplayName: string;
  readonly iconKey: string;
  readonly modelId: string;
  readonly usage: UsageMetricsDto;
  readonly turnCount: number;
  readonly costEstimated: boolean;
}

/** 按项目聚合的用量排行条目（`projectId === ''` 表示自由对话）。 */
export interface ProjectUsageRowDto {
  readonly projectId: string;
  readonly displayName: string;
  readonly usage: UsageMetricsDto;
  readonly sessionCount: number;
  readonly turnCount: number;
}

/** 高消耗会话排行条目（用于右侧详情抽屉跳转下钻）。 */
export interface TopUsageSessionRowDto {
  readonly sessionId: string;
  readonly title: string;
  readonly projectName: string;
  readonly modelId: string;
  readonly usage: UsageMetricsDto;
  readonly updatedUnixMs: number;
}

/** 所选时间范围内的本地用量总览 KPI 汇总。 */
export interface UsageLocalSummaryDto {
  readonly total: UsageMetricsDto;
  readonly cacheHitRate: number;
  readonly totalTurns: number;
  readonly activeSessions: number;
  readonly activeProviders: number;
  readonly hasEstimatedCost: boolean;
}

/** `UsageService.GetUsageOverview` 归一化响应。 */
export interface UsageOverviewDto {
  readonly providers: readonly ProviderQuotaSnapshotDto[];
  readonly unsignedProviderCount: number;
  readonly localSummary: UsageLocalSummaryDto;
  readonly dailyBuckets: readonly UsageDailyBucketDto[];
  readonly topModels: readonly ModelUsageRowDto[];
  readonly topProjects: readonly ProjectUsageRowDto[];
  readonly generatedAtUnixMs: number;
}

/** `UsageService.RefreshProviderQuota` 归一化响应。 */
export interface RefreshProviderQuotaResult {
  readonly providers: readonly ProviderQuotaSnapshotDto[];
  readonly refreshedCount: number;
  readonly skippedCooldownCount: number;
}

/** `UsageService.GetProviderUsageDetail` 归一化响应。 */
export interface ProviderUsageDetailDto {
  readonly snapshot: ProviderQuotaSnapshotDto | null;
  readonly models: readonly ModelUsageRowDto[];
  readonly topSessions: readonly TopUsageSessionRowDto[];
  readonly dailyBuckets: readonly UsageDailyBucketDto[];
}

/** `WatchNotices` 推送的实时订阅额度阈值预警归一化载荷。 */
export interface QuotaThresholdNoticeDto {
  readonly providerId: string;
  readonly accountId: string;
  readonly accountLabel: string;
  readonly displayName: string;
  readonly windowId: string;
  readonly usedPercent: number;
  readonly resetsAtUnixMs: number;
  readonly level: QuotaAlertLevel;
}

// ==============================
// 导出 RPC 请求入参类型
// ==============================

/** 查询用量总览与已登录助手配额的请求参数。 */
export interface GetUsageOverviewInput {
  readonly range?: UsageTimeRangeKey;
  readonly tzOffsetMinutes?: number;
  readonly includeUnsignedProviders?: boolean;
}

/** 手动刷新单个或全部已登录助手配额的请求参数。 */
export interface RefreshProviderQuotaInput {
  readonly providerId?: string;
  /** 可选目标账号 ID（`design/0068`，仅刷新该引擎下指定账号；空则错峰刷新该引擎全部账号）。 */
  readonly accountId?: string;
  readonly force?: boolean;
}

/** 查询单个助手完整窗口、模型分布与高消耗会话明细的请求参数。 */
export interface GetProviderUsageDetailInput {
  readonly providerId: string;
  /** 可选目标账号 ID（`design/0068`，指定时仅统计该账号的独立配额与消耗明细）。 */
  readonly accountId?: string;
  readonly range?: UsageTimeRangeKey;
  readonly tzOffsetMinutes?: number;
}

// ==============================
// 私有类型收敛与枚举映射表
// ==============================

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

function asStr(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v);
}

function asNum(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (v == null || v === '') return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function asBool(v: unknown): boolean {
  return v === true;
}

const HARNESS_KIND_MAP: Readonly<Record<string, HarnessKind__Output>> = {
  '0': 'HARNESS_KIND_UNSPECIFIED',
  '1': 'HARNESS_KIND_BAMBOO',
  '2': 'HARNESS_KIND_ACP',
  '3': 'HARNESS_KIND_ANTIGRAVITY',
  '4': 'HARNESS_KIND_PI',
  '5': 'HARNESS_KIND_CLAUDE_CODE',
  '6': 'HARNESS_KIND_CODEX',
  HARNESS_KIND_UNSPECIFIED: 'HARNESS_KIND_UNSPECIFIED',
  HARNESS_KIND_BAMBOO: 'HARNESS_KIND_BAMBOO',
  HARNESS_KIND_ACP: 'HARNESS_KIND_ACP',
  HARNESS_KIND_ANTIGRAVITY: 'HARNESS_KIND_ANTIGRAVITY',
  HARNESS_KIND_PI: 'HARNESS_KIND_PI',
  HARNESS_KIND_CLAUDE_CODE: 'HARNESS_KIND_CLAUDE_CODE',
  HARNESS_KIND_CODEX: 'HARNESS_KIND_CODEX',
};

const HARNESS_AUTH_STATE_MAP: Readonly<Record<string, HarnessAuthState__Output>> = {
  '0': 'HARNESS_AUTH_STATE_UNSPECIFIED',
  '1': 'HARNESS_AUTH_STATE_UNKNOWN',
  '2': 'HARNESS_AUTH_STATE_AUTHENTICATED',
  '3': 'HARNESS_AUTH_STATE_REQUIRED',
  HARNESS_AUTH_STATE_UNSPECIFIED: 'HARNESS_AUTH_STATE_UNSPECIFIED',
  HARNESS_AUTH_STATE_UNKNOWN: 'HARNESS_AUTH_STATE_UNKNOWN',
  HARNESS_AUTH_STATE_AUTHENTICATED: 'HARNESS_AUTH_STATE_AUTHENTICATED',
  HARNESS_AUTH_STATE_REQUIRED: 'HARNESS_AUTH_STATE_REQUIRED',
};

const QUOTA_SUPPORT_KIND_MAP: Readonly<Record<string, QuotaSupportKindDto>> = {
  '0': 'unspecified',
  '1': 'live_plan',
  '2': 'pay_as_you_go',
  '3': 'local_only',
  QUOTA_SUPPORT_KIND_UNSPECIFIED: 'unspecified',
  QUOTA_SUPPORT_KIND_LIVE_PLAN: 'live_plan',
  QUOTA_SUPPORT_KIND_PAY_AS_YOU_GO: 'pay_as_you_go',
  QUOTA_SUPPORT_KIND_LOCAL_ONLY: 'local_only',
  unspecified: 'unspecified',
  live_plan: 'live_plan',
  pay_as_you_go: 'pay_as_you_go',
  local_only: 'local_only',
};

const QUOTA_FETCH_STATUS_MAP: Readonly<Record<string, QuotaFetchStatusDto>> = {
  '0': 'unspecified',
  '1': 'ok',
  '2': 'stale',
  '3': 'rate_limited',
  '4': 'auth_expired',
  '5': 'unavailable',
  '6': 'unsupported',
  QUOTA_FETCH_STATUS_UNSPECIFIED: 'unspecified',
  QUOTA_FETCH_STATUS_OK: 'ok',
  QUOTA_FETCH_STATUS_STALE: 'stale',
  QUOTA_FETCH_STATUS_RATE_LIMITED: 'rate_limited',
  QUOTA_FETCH_STATUS_AUTH_EXPIRED: 'auth_expired',
  QUOTA_FETCH_STATUS_UNAVAILABLE: 'unavailable',
  QUOTA_FETCH_STATUS_UNSUPPORTED: 'unsupported',
  unspecified: 'unspecified',
  ok: 'ok',
  stale: 'stale',
  rate_limited: 'rate_limited',
  auth_expired: 'auth_expired',
  unavailable: 'unavailable',
  unsupported: 'unsupported',
};

const QUOTA_PACING_STATE_MAP: Readonly<Record<string, QuotaPacingStateDto>> = {
  '0': 'unspecified',
  '1': 'steady',
  '2': 'fast',
  '3': 'critical',
  QUOTA_PACING_STATE_UNSPECIFIED: 'unspecified',
  QUOTA_PACING_STATE_STEADY: 'steady',
  QUOTA_PACING_STATE_FAST: 'fast',
  QUOTA_PACING_STATE_CRITICAL: 'critical',
  unspecified: 'unspecified',
  steady: 'steady',
  fast: 'fast',
  critical: 'critical',
};

function normalizeHarnessKind(raw: unknown): HarnessKind__Output {
  const key = raw == null ? '' : String(raw).trim();
  return HARNESS_KIND_MAP[key] ?? HARNESS_KIND_MAP[key.toUpperCase()] ?? 'HARNESS_KIND_UNSPECIFIED';
}

function normalizeHarnessAuthState(raw: unknown): HarnessAuthState__Output {
  const key = raw == null ? '' : String(raw).trim();
  return (
    HARNESS_AUTH_STATE_MAP[key] ??
    HARNESS_AUTH_STATE_MAP[key.toUpperCase()] ??
    'HARNESS_AUTH_STATE_UNSPECIFIED'
  );
}

// ==============================
// 导出枚举转换与防御性归一化函数
// ==============================

/**
 * 将前端时间范围键转换为 Proto `UsageTimeRange` 字符串枚举值。
 *
 * @param range - 前端时间范围键（缺省或非法值回退 `'USAGE_TIME_RANGE_7D'`）
 * @returns Proto 枚举字符串名称
 */
export function toProtoUsageTimeRange(range?: UsageTimeRangeKey): UsageTimeRange__Output {
  switch (range) {
    case 'today':
      return 'USAGE_TIME_RANGE_TODAY';
    case 'yesterday':
      return 'USAGE_TIME_RANGE_YESTERDAY';
    case '24h':
      return 'USAGE_TIME_RANGE_24H';
    case '30d':
      return 'USAGE_TIME_RANGE_30D';
    case '7d':
    default:
      return 'USAGE_TIME_RANGE_7D';
  }
}

/**
 * 将任意 Proto 字符串、数字或简写时间范围归一化为有界 {@link UsageTimeRangeKey}。
 */
export function normalizeUsageTimeRange(raw: unknown): UsageTimeRangeKey {
  const key = raw == null ? '' : String(raw).trim().toUpperCase();
  if (key === 'TODAY' || key === 'USAGE_TIME_RANGE_TODAY' || key === '4') return 'today';
  if (key === 'YESTERDAY' || key === 'USAGE_TIME_RANGE_YESTERDAY' || key === '5') {
    return 'yesterday';
  }
  if (key === '24H' || key === 'USAGE_TIME_RANGE_24H' || key === '6') return '24h';
  if (
    key === '30D' ||
    key === 'USAGE_TIME_RANGE_30D' ||
    key === '2' ||
    key === 'ALL' ||
    key === 'USAGE_TIME_RANGE_ALL' ||
    key === '3'
  ) {
    return '30d';
  }
  return '7d';
}

/** 归一化 `QuotaSupportKind`（兼容 Proto 枚举名、数字与小写简写）。 */
export function normalizeQuotaSupportKind(raw: unknown): QuotaSupportKindDto {
  const key = raw == null ? '' : String(raw).trim();
  return (
    QUOTA_SUPPORT_KIND_MAP[key] ??
    QUOTA_SUPPORT_KIND_MAP[key.toUpperCase()] ??
    QUOTA_SUPPORT_KIND_MAP[key.toLowerCase()] ??
    'unspecified'
  );
}

/** 归一化 `QuotaFetchStatus`（兼容 Proto 枚举名、数字与小写简写）。 */
export function normalizeQuotaFetchStatus(raw: unknown): QuotaFetchStatusDto {
  const key = raw == null ? '' : String(raw).trim();
  return (
    QUOTA_FETCH_STATUS_MAP[key] ??
    QUOTA_FETCH_STATUS_MAP[key.toUpperCase()] ??
    QUOTA_FETCH_STATUS_MAP[key.toLowerCase()] ??
    'unspecified'
  );
}

/** 归一化 `QuotaPacingState`（兼容 Proto 枚举名、数字与小写简写）。 */
export function normalizeQuotaPacingState(raw: unknown): QuotaPacingStateDto {
  const key = raw == null ? '' : String(raw).trim();
  return (
    QUOTA_PACING_STATE_MAP[key] ??
    QUOTA_PACING_STATE_MAP[key.toUpperCase()] ??
    QUOTA_PACING_STATE_MAP[key.toLowerCase()] ??
    'unspecified'
  );
}

/** 归一化 `UsageMetrics`（兼容字符串化 uint64 与缺省字段）。 */
export function normalizeUsageMetrics(raw: unknown): UsageMetricsDto {
  const r = asRecord(raw);
  return {
    inputTokens: asNum(r.inputTokens ?? r.input_tokens),
    outputTokens: asNum(r.outputTokens ?? r.output_tokens),
    cacheReadTokens: asNum(r.cacheReadTokens ?? r.cache_read_tokens),
    cacheWriteTokens: asNum(r.cacheWriteTokens ?? r.cache_write_tokens),
    costUsd: asNum(r.costUsd ?? r.cost_usd),
    thoughtTokens: asNum(r.thoughtTokens ?? r.thought_tokens),
  };
}

function normalizeOptionalBool(
  r: Record<string, unknown>,
  camelKey: string,
  snakeKey: string,
): boolean | null {
  const oneofKey = `_${camelKey}`;
  if (oneofKey in r) {
    if (r[oneofKey] !== camelKey) return null;
    const v = r[camelKey];
    return typeof v === 'boolean' ? v : asBool(v);
  }
  if (camelKey in r && r[camelKey] !== undefined && r[camelKey] !== null) {
    return asBool(r[camelKey]);
  }
  if (snakeKey in r && r[snakeKey] !== undefined && r[snakeKey] !== null) {
    return asBool(r[snakeKey]);
  }
  return null;
}

function parseOptionalUsedPercent(r: Record<string, unknown>): number | null {
  const raw = 'usedPercent' in r ? r.usedPercent : r.used_percent;
  if (raw === undefined || raw === null || raw === '') return null;
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return n;
}

function normalizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const s = asStr(item).trim();
    if (s) out.push(s);
  }
  return out;
}

/** 归一化单个配额窗口 `QuotaWindow`。 */
export function normalizeQuotaWindow(raw: unknown): QuotaWindowDto {
  const r = asRecord(raw);
  return {
    windowId: asStr(r.windowId ?? r.window_id),
    label: asStr(r.label),
    scopeModel: asStr(r.scopeModel ?? r.scope_model),
    usedPercent: asNum(r.usedPercent ?? r.used_percent),
    windowDurationMins: asNum(r.windowDurationMins ?? r.window_duration_mins),
    resetsAtUnixMs: asNum(r.resetsAtUnixMs ?? r.resets_at_unix_ms),
    pacing: normalizeQuotaPacingState(r.pacing),
    isPrimary: asBool(r.isPrimary ?? r.is_primary),
    usedValue: asNum(r.usedValue ?? r.used_value),
    limitValue: asNum(r.limitValue ?? r.limit_value),
    unit: asStr(r.unit),
    groupId: asStr(r.groupId ?? r.group_id),
    applicableModelIds: normalizeStringList(r.applicableModelIds ?? r.applicable_model_ids),
    observedAtUnixMs: asNum(r.observedAtUnixMs ?? r.observed_at_unix_ms),
  };
}

/** 归一化可选套餐外消费 / 余额结构 `ExtraUsageInfo`。 */
export function normalizeExtraUsageInfo(raw: unknown): ExtraUsageInfoDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    enabled: asBool(r.enabled),
    usedAmount: asNum(r.usedAmount ?? r.used_amount),
    limitAmount: asNum(r.limitAmount ?? r.limit_amount),
    currency: asStr(r.currency),
    remainingCredits: asNum(r.remainingCredits ?? r.remaining_credits),
  };
}

/** 归一化单个服务商配额快照 `ProviderQuotaSnapshot`（缺省 `windows` 自动归为 `[]`，丢弃越界坏窗）。 */
export function normalizeProviderQuotaSnapshot(raw: unknown): ProviderQuotaSnapshotDto {
  const r = asRecord(raw);
  const rawWindows = r.windows;
  const rawExtra = r.extraUsage ?? r.extra_usage;
  let hadDroppedWindow = false;
  const normalizedWindows: QuotaWindowDto[] = [];
  if (Array.isArray(rawWindows)) {
    for (const item of rawWindows) {
      const rec = asRecord(item);
      const parsedPct = parseOptionalUsedPercent(rec);
      // 若原始对象显式携带了非法百分比（NaN/越界）则剔除，避免伪造 0% 满额；兼容缺省 proto3 零值由上层或测试构造。
      if (
        ('usedPercent' in rec || 'used_percent' in rec) &&
        parsedPct === null
      ) {
        hadDroppedWindow = true;
        continue;
      }
      normalizedWindows.push(normalizeQuotaWindow(item));
    }
  }
  const rawComplete = normalizeOptionalBool(r, 'windowsComplete', 'windows_complete');
  const windowsComplete = hadDroppedWindow ? false : rawComplete;
  const rawAccountId = asStr(r.accountId ?? r.account_id).trim().toLowerCase();
  const accountId = !rawAccountId || rawAccountId === 'default' ? 'default' : rawAccountId;
  return {
    providerId: asStr(r.providerId ?? r.provider_id),
    accountId,
    accountLabel: asStr(r.accountLabel ?? r.account_label),
    harnessKind: normalizeHarnessKind(r.harnessKind ?? r.harness_kind),
    displayName: asStr(r.displayName ?? r.display_name),
    iconKey: asStr(r.iconKey ?? r.icon_key),
    authState: normalizeHarnessAuthState(r.authState ?? r.auth_state),
    supportKind: normalizeQuotaSupportKind(r.supportKind ?? r.support_kind),
    fetchStatus: normalizeQuotaFetchStatus(r.fetchStatus ?? r.fetch_status),
    planLabel: asStr(r.planLabel ?? r.plan_label),
    maskedAccount: asStr(r.maskedAccount ?? r.masked_account),
    accountIdentityHash: asStr(r.accountIdentityHash ?? r.account_identity_hash)
      .trim()
      .toLowerCase(),
    windows: normalizedWindows,
    extraUsage: normalizeExtraUsageInfo(rawExtra),
    dataSource: asStr(r.dataSource ?? r.data_source),
    fetchedAtUnixMs: asNum(r.fetchedAtUnixMs ?? r.fetched_at_unix_ms),
    cooldownUntilUnixMs: asNum(r.cooldownUntilUnixMs ?? r.cooldown_until_unix_ms),
    statusMessage: asStr(r.statusMessage ?? r.status_message),
    diagnosticCode: asStr(r.diagnosticCode ?? r.diagnostic_code),
    rangeLocalUsage: normalizeUsageMetrics(r.rangeLocalUsage ?? r.range_local_usage),
    rangeTurnCount: asNum(r.rangeTurnCount ?? r.range_turn_count),
    rangeSessionCount: asNum(r.rangeSessionCount ?? r.range_session_count),
    windowsComplete,
  };
}

/** 归一化单日用量桶 `UsageDailyBucket`（含 `byProvider` 映射表归一化）。 */
export function normalizeUsageDailyBucket(raw: unknown): UsageDailyBucketDto {
  const r = asRecord(raw);
  const rawMap = r.byProvider ?? r.by_provider;
  const byProvider: Record<string, UsageMetricsDto> = {};
  if (rawMap && typeof rawMap === 'object' && !Array.isArray(rawMap)) {
    for (const [k, v] of Object.entries(rawMap as Record<string, unknown>)) {
      byProvider[k] = normalizeUsageMetrics(v);
    }
  }
  return {
    dayKey: asStr(r.dayKey ?? r.day_key),
    total: normalizeUsageMetrics(r.total),
    turnCount: asNum(r.turnCount ?? r.turn_count),
    byProvider,
  };
}

/** 归一化模型用量排行条目 `ModelUsageRow`。 */
export function normalizeModelUsageRow(raw: unknown): ModelUsageRowDto {
  const r = asRecord(raw);
  return {
    providerId: asStr(r.providerId ?? r.provider_id),
    providerDisplayName: asStr(r.providerDisplayName ?? r.provider_display_name),
    iconKey: asStr(r.iconKey ?? r.icon_key),
    modelId: asStr(r.modelId ?? r.model_id),
    usage: normalizeUsageMetrics(r.usage),
    turnCount: asNum(r.turnCount ?? r.turn_count),
    costEstimated: asBool(r.costEstimated ?? r.cost_estimated),
  };
}

/** 归一化项目用量排行条目 `ProjectUsageRow`。 */
export function normalizeProjectUsageRow(raw: unknown): ProjectUsageRowDto {
  const r = asRecord(raw);
  return {
    projectId: asStr(r.projectId ?? r.project_id),
    displayName: asStr(r.displayName ?? r.display_name),
    usage: normalizeUsageMetrics(r.usage),
    sessionCount: asNum(r.sessionCount ?? r.session_count),
    turnCount: asNum(r.turnCount ?? r.turn_count),
  };
}

/** 归一化高消耗会话排行条目 `TopUsageSessionRow`。 */
export function normalizeTopUsageSessionRow(raw: unknown): TopUsageSessionRowDto {
  const r = asRecord(raw);
  return {
    sessionId: asStr(r.sessionId ?? r.session_id),
    title: asStr(r.title),
    projectName: asStr(r.projectName ?? r.project_name),
    modelId: asStr(r.modelId ?? r.model_id),
    usage: normalizeUsageMetrics(r.usage),
    updatedUnixMs: asNum(r.updatedUnixMs ?? r.updated_unix_ms),
  };
}

/** 归一化本地用量总览 KPI 汇总 `UsageLocalSummary`。 */
export function normalizeUsageLocalSummary(raw: unknown): UsageLocalSummaryDto {
  const r = asRecord(raw);
  return {
    total: normalizeUsageMetrics(r.total),
    cacheHitRate: asNum(r.cacheHitRate ?? r.cache_hit_rate),
    totalTurns: asNum(r.totalTurns ?? r.total_turns),
    activeSessions: asNum(r.activeSessions ?? r.active_sessions),
    activeProviders: asNum(r.activeProviders ?? r.active_providers),
    hasEstimatedCost: asBool(r.hasEstimatedCost ?? r.has_estimated_cost),
  };
}

/**
 * 归一化 `GetUsageOverviewResponse`（遵循 `incidents/0004` 补齐所有被 Connect-Web 省略的空数组与默认值）。
 */
export function normalizeUsageOverview(raw: unknown): UsageOverviewDto {
  const r = asRecord(raw);
  const rawProviders = r.providers;
  const rawDaily = r.dailyBuckets ?? r.daily_buckets;
  const rawModels = r.topModels ?? r.top_models;
  const rawProjects = r.topProjects ?? r.top_projects;
  return {
    providers: Array.isArray(rawProviders) ? rawProviders.map(normalizeProviderQuotaSnapshot) : [],
    unsignedProviderCount: asNum(r.unsignedProviderCount ?? r.unsigned_provider_count),
    localSummary: normalizeUsageLocalSummary(r.localSummary ?? r.local_summary),
    dailyBuckets: Array.isArray(rawDaily) ? rawDaily.map(normalizeUsageDailyBucket) : [],
    topModels: Array.isArray(rawModels) ? rawModels.map(normalizeModelUsageRow) : [],
    topProjects: Array.isArray(rawProjects) ? rawProjects.map(normalizeProjectUsageRow) : [],
    generatedAtUnixMs: asNum(r.generatedAtUnixMs ?? r.generated_at_unix_ms),
  };
}

/** 归一化 `RefreshProviderQuotaResponse`（遵循 `incidents/0004`）。 */
export function normalizeRefreshProviderQuota(raw: unknown): RefreshProviderQuotaResult {
  const r = asRecord(raw);
  const rawProviders = r.providers;
  return {
    providers: Array.isArray(rawProviders) ? rawProviders.map(normalizeProviderQuotaSnapshot) : [],
    refreshedCount: asNum(r.refreshedCount ?? r.refreshed_count),
    skippedCooldownCount: asNum(r.skippedCooldownCount ?? r.skipped_cooldown_count),
  };
}

/** 归一化 `GetProviderUsageDetailResponse`（遵循 `incidents/0004`）。 */
export function normalizeProviderUsageDetail(raw: unknown): ProviderUsageDetailDto {
  const r = asRecord(raw);
  const rawModels = r.models;
  const rawSessions = r.topSessions ?? r.top_sessions;
  const rawDaily = r.dailyBuckets ?? r.daily_buckets;
  return {
    snapshot:
      r.snapshot && typeof r.snapshot === 'object'
        ? normalizeProviderQuotaSnapshot(r.snapshot)
        : null,
    models: Array.isArray(rawModels) ? rawModels.map(normalizeModelUsageRow) : [],
    topSessions: Array.isArray(rawSessions) ? rawSessions.map(normalizeTopUsageSessionRow) : [],
    dailyBuckets: Array.isArray(rawDaily) ? rawDaily.map(normalizeUsageDailyBucket) : [],
  };
}

/**
 * 归一化 `QuotaThresholdNotice` 实时推送载荷。
 *
 * @remarks
 * 支持显式 `level`（`'critical'` / `'warning'` / `'elevated'`），缺省时按 `usedPercent`
 * 水位自动推导（`>= 95` -> `'critical'`、`>= 85` -> `'warning'`，其余 `'elevated'`）。
 */
export function normalizeQuotaThresholdNotice(raw: unknown): QuotaThresholdNoticeDto {
  const r = asRecord(raw);
  const usedPercent = asNum(r.usedPercent ?? r.used_percent);
  const rawLevel = asStr(r.level).trim().toLowerCase();
  let level: QuotaAlertLevel;
  if (rawLevel === 'critical') {
    level = 'critical';
  } else if (rawLevel === 'warning') {
    level = 'warning';
  } else if (rawLevel === 'elevated') {
    level = 'elevated';
  } else if (usedPercent >= 95) {
    level = 'critical';
  } else if (usedPercent >= 85) {
    level = 'warning';
  } else {
    level = 'elevated';
  }
  const rawAccountId = asStr(r.accountId ?? r.account_id).trim().toLowerCase();
  return {
    providerId: asStr(r.providerId ?? r.provider_id),
    accountId: !rawAccountId || rawAccountId === 'default' ? 'default' : rawAccountId,
    accountLabel: asStr(r.accountLabel ?? r.account_label),
    displayName: asStr(r.displayName ?? r.display_name),
    windowId: asStr(r.windowId ?? r.window_id),
    usedPercent,
    resetsAtUnixMs: asNum(r.resetsAtUnixMs ?? r.resets_at_unix_ms),
    level,
  };
}

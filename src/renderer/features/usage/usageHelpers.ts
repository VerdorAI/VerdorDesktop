/**
 * `[Renderer]` 幽篁「用量与订阅额度」（Usage）纯格式化、语义色阶与状态映射辅助函数（`design/0056`）。
 *
 * @remarks
 * - 全部界面展示文案严格遵循 `design/0056 §三.5` 与 `spec/0007` 白话表达红线，
 *   禁止将原始协议窗口键（如 `five_hour` / `seven_day` / `primary`）直接暴露到 L0–L2 界面；
 * - 全部色阶仅返回语义 CSS 变量名或语义 Tailwind 类名，严禁硬编码 Hex 色值（`spec/0008`）。
 */

import type {
  ProviderQuotaSnapshotDto,
  QuotaPacingStateDto,
  QuotaWindowDto,
  UsageMetricsDto,
  UsageTimeRangeKey,
} from '@shared/types/index';
import {
  QUOTA_AUTO_POLL_INTERVAL_MS,
  QUOTA_MANUAL_REFRESH_COOLDOWN_MS,
  QUOTA_OPEN_AUTO_REFRESH_AGE_MS,
} from '@/stores/usage.store';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';

function ut(key: string, options?: Record<string, unknown>): string {
  return rendererI18n.t(`market:${key}`, {
    lng: getActiveRendererLocale(),
    ...options,
  });
}

export {
  QUOTA_AUTO_POLL_INTERVAL_MS,
  QUOTA_MANUAL_REFRESH_COOLDOWN_MS,
  QUOTA_OPEN_AUTO_REFRESH_AGE_MS,
};

// ==============================
// 导出语义元数据类型
// ==============================

/** 配额三段语义水位级别。 */
export type QuotaSeverityTier = 'normal' | 'warning' | 'critical';

/** 配额进度环与进度条的三段语义色彩元数据。 */
export interface QuotaSeverityMeta {
  readonly tier: QuotaSeverityTier;
  readonly strokeVar: string;
  readonly trackVar: string;
  readonly textClass: string;
  readonly badgeClass: string;
  readonly barClass: string;
}

/** 消耗节奏微标展示元数据。 */
export interface QuotaPacingMeta {
  readonly label: string;
  readonly badgeClass: string;
}

/** 分组后的已登录助手快照集合。 */
export interface PartitionedProviderSnapshots {
  readonly livePlan: readonly ProviderQuotaSnapshotDto[];
  readonly localOrPayg: readonly ProviderQuotaSnapshotDto[];
}

/** 按模型分组归集后的配额窗口集合。 */
export interface QuotaWindowGroup {
  readonly groupId: string;
  readonly groupName: string;
  readonly windows: readonly QuotaWindowDto[];
}

/** 面向当前模型的配额窗口精准筛选结果（剔除其他无关模型池）。 */
export interface ApplicableQuotaWindowSelection {
  /** 仅包含适用于当前模型的配额分组。 */
  readonly groups: readonly QuotaWindowGroup[];
  /** 是否明确命中了当前模型对应的分组或模型窗口。 */
  readonly matchedCurrentModel: boolean;
  /** 被过滤掉的其他模型分组数量。 */
  readonly filteredOutGroupCount: number;
}

/** Token 四维构成色带的分段结构（缓存读 / 输入 / 输出 / 思考与缓存写）。 */
export interface TokenCompositionSegment {
  readonly key: 'cacheRead' | 'input' | 'output' | 'thought';
  readonly label: string;
  readonly value: number;
  readonly percent: number;
  readonly colorVar: string;
}

/** 对话底栏左侧额度摘要判别联合结构（`design/0066 §工作方式.2`）。 */
export type RepresentativeQuotaSummary =
  | { readonly kind: 'none' }
  | { readonly kind: 'pay_as_you_go'; readonly label: string }
  | { readonly kind: 'local_only'; readonly label: string }
  | { readonly kind: 'auth_expired'; readonly label: string }
  | { readonly kind: 'unavailable'; readonly label: string }
  | { readonly kind: 'stale'; readonly label: string; readonly planLabel: string }
  | { readonly kind: 'inspect_groups'; readonly label: string; readonly planLabel: string }
  | {
      readonly kind: 'window';
      readonly window: QuotaWindowDto;
      readonly planLabel: string;
      readonly windowLabel: string;
      readonly remainingPercent: number;
      readonly remainingText: string;
      readonly statusLabel: string;
      readonly severity: QuotaSeverityMeta;
      readonly emphasized: boolean;
    };

// ==============================
// 私有窗口键与星期映射表
// ==============================

const KNOWN_RAW_WINDOW_LABEL_KEYS: Readonly<Record<string, string>> = {
  five_hour: 'usage.helpers.windowLabels.five_hour',
  '5h': 'usage.helpers.windowLabels.five_hour',
  seven_day: 'usage.helpers.windowLabels.seven_day',
  '7d': 'usage.helpers.windowLabels.seven_day',
  seven_day_sonnet: 'usage.helpers.windowLabels.seven_day_sonnet',
  seven_day_opus: 'usage.helpers.windowLabels.seven_day_opus',
  monthly_credits: 'usage.helpers.windowLabels.monthly_credits',
  billing_period: 'usage.helpers.windowLabels.billing_period',
  monthly_premium: 'usage.helpers.windowLabels.monthly_premium',
  premium_interactions: 'usage.helpers.windowLabels.monthly_premium',
};

const DEFAULT_SNAPSHOT_FRESHNESS_MS = 5 * 60 * 1000;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function formatCompactDecimal(value: number, suffix: string): string {
  if (value >= 100) {
    return `${Math.round(value)}${suffix}`;
  }
  const fixed = value.toFixed(1);
  return `${fixed.endsWith('.0') ? fixed.slice(0, -2) : fixed}${suffix}`;
}

// ==============================
// 导出数值、时间与文案格式化函数
// ==============================

/**
 * 汇总单个 {@link UsageMetricsDto} 的总 Token 数（输入 + 输出 + 缓存读 + 缓存写 + 思考）。
 */
export function sumUsageTokens(metrics: UsageMetricsDto | null | undefined): number {
  if (!metrics) return 0;
  const parts = [
    metrics.inputTokens,
    metrics.outputTokens,
    metrics.cacheReadTokens,
    metrics.cacheWriteTokens,
    metrics.thoughtTokens,
  ];
  let total = 0;
  for (const item of parts) {
    if (Number.isFinite(item) && item > 0) {
      total += item;
    }
  }
  return total;
}

/**
 * 格式化 Token 数量为紧凑人类可读字符串（如 `48.6M`、`84.2k`、`320`）。
 */
export function formatUsageTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000_000) return formatCompactDecimal(n / 1_000_000_000, 'B');
  if (n >= 1_000_000) return formatCompactDecimal(n / 1_000_000, 'M');
  if (n >= 1_000) return formatCompactDecimal(n / 1_000, 'k');
  return String(Math.round(n));
}

/**
 * 格式化估算美元费用（如 `$96.40`；无费用或非正数返回 `—`）。
 */
export function formatUsageUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return '—';
  if (usd < 0.01) return '<$0.01';
  if (usd >= 1000) {
    return `$${usd.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `$${usd.toFixed(2)}`;
}

/**
 * 格式化百分比数值（默认取整，如 `78%`；指定小数位时如 `74.2%`）。
 */
export function formatUsagePercent(pct: number, decimals = 0): string {
  const clamped = clampPercent(pct);
  if (decimals <= 0) {
    return `${Math.round(clamped)}%`;
  }
  return `${clamped.toFixed(decimals)}%`;
}

/**
 * 以未舍入的 `usedPercent` 精确计算剩余百分比（`100 - usedPercent`，范围 `[0, 100]`）。
 */
export function computeRemainingPercent(usedPercent: number): number {
  const clamped = clampPercent(usedPercent);
  return Math.max(0, Math.min(100, 100 - clamped));
}

/**
 * 计算当前配额窗口按时间线性推进的「预期剩余百分比」（`0..100`）；
 * 当窗口时长或重置时间缺失/已过重置点时返回 `null`（诚实不绘制参考刻度线）。
 */
export function computeWindowExpectedRemainingPercent(
  win: Pick<QuotaWindowDto, 'windowDurationMins' | 'resetsAtUnixMs'>,
  nowMs = Date.now(),
): number | null {
  if (
    !Number.isFinite(win.windowDurationMins) ||
    win.windowDurationMins <= 0 ||
    !Number.isFinite(win.resetsAtUnixMs) ||
    win.resetsAtUnixMs <= nowMs
  ) {
    return null;
  }
  const durationMs = win.windowDurationMins * 60_000;
  const remainingMs = win.resetsAtUnixMs - nowMs;
  if (remainingMs <= 0 || remainingMs >= durationMs) {
    return null;
  }
  const pct = (remainingMs / durationMs) * 100;
  if (!Number.isFinite(pct) || pct <= 2 || pct >= 98) {
    return null;
  }
  return pct;
}

/**
 * 将六维 {@link UsageMetricsDto} 归集为四色构成色带分段（缓存读取 / 输入 / 输出 / 思考与缓存写）。
 */
export function buildTokenComposition(
  metrics: UsageMetricsDto | null | undefined,
): readonly TokenCompositionSegment[] {
  if (!metrics) return [];
  const cacheRead = Number.isFinite(metrics.cacheReadTokens) && metrics.cacheReadTokens > 0 ? metrics.cacheReadTokens : 0;
  const input = Number.isFinite(metrics.inputTokens) && metrics.inputTokens > 0 ? metrics.inputTokens : 0;
  const output = Number.isFinite(metrics.outputTokens) && metrics.outputTokens > 0 ? metrics.outputTokens : 0;
  const thoughtAndCacheWrite =
    (Number.isFinite(metrics.thoughtTokens) && metrics.thoughtTokens > 0 ? metrics.thoughtTokens : 0) +
    (Number.isFinite(metrics.cacheWriteTokens) && metrics.cacheWriteTokens > 0 ? metrics.cacheWriteTokens : 0);

  const total = cacheRead + input + output + thoughtAndCacheWrite;
  if (total <= 0) return [];

  const raw: Array<Omit<TokenCompositionSegment, 'percent'>> = [
    { key: 'cacheRead', label: ut('usage.helpers.composition.cacheRead'), value: cacheRead, colorVar: 'var(--primary)' },
    { key: 'input', label: ut('usage.helpers.composition.input'), value: input, colorVar: 'var(--verdor-lapis)' },
    { key: 'output', label: ut('usage.helpers.composition.output'), value: output, colorVar: 'var(--verdor-amber)' },
    {
      key: 'thought',
      label:
        metrics.thoughtTokens > 0
          ? ut('usage.helpers.composition.thought')
          : ut('usage.helpers.composition.cacheWrite'),
      value: thoughtAndCacheWrite,
      colorVar: 'var(--verdor-plum)',
    },
  ];

  return raw
    .filter((item) => item.value > 0)
    .map((item) => ({
      ...item,
      percent: (item.value / total) * 100,
    }));
}

/**
 * 格式化剩余百分比文案（`design/0066 §数据与接口.1`）：
 * 仅真零显示 `0%`；`(0, 1)` 显示 `<1%`；`(99, 100)` 显示 `>99%`；真满显示 `100%`；
 * 靠近告警阈值边界（`5%` / `15%` / `25%`）保留 1 位小数以免与语义提示冲突，其余取整。
 */
export function formatRemainingPercent(usedPercent: number): string {
  const rem = computeRemainingPercent(usedPercent);
  if (rem <= 0) return '0%';
  if (rem < 1) return '<1%';
  if (rem >= 100) return '100%';
  if (rem > 99) return '>99%';
  const nearBoundary =
    (rem > 4.5 && rem < 5.5 && rem !== 5) ||
    (rem > 14.5 && rem < 15.5 && rem !== 15) ||
    (rem > 24.5 && rem < 25.5 && rem !== 25);
  if (nearBoundary) {
    return `${rem.toFixed(1)}%`;
  }
  return `${Math.round(rem)}%`;
}

/**
 * 返回独立于色彩的剩余额度状态文案（无告警时返回空字符串）。
 */
export function getRemainingStatusText(usedPercent: number): string {
  const rem = computeRemainingPercent(usedPercent);
  if (rem <= 0) return ut('usage.helpers.remainingStatus.exhausted');
  if (rem <= 5) return ut('usage.helpers.remainingStatus.critical');
  if (rem <= 15) return ut('usage.helpers.remainingStatus.low');
  return '';
}

/**
 * 根据真实分钟时长推导人类可读周期标签（300 -> `5 小时`，10080 -> `7 天`，27–32 天 -> `本月`）。
 */
export function formatWindowDurationLabel(durationMins?: number): string {
  if (!durationMins || !Number.isFinite(durationMins) || durationMins <= 0) return '';
  const mins = Math.round(durationMins);
  if (mins === 300) return ut('usage.helpers.duration.fiveHour');
  if (mins === 10080) return ut('usage.helpers.duration.sevenDay');
  if (mins >= 27 * 1440 && mins <= 32 * 1440) return ut('usage.helpers.duration.monthly');
  if (mins >= 1440 && mins % 1440 === 0) return ut('usage.helpers.duration.days', { count: mins / 1440 });
  if (mins >= 1440) return ut('usage.helpers.duration.days', { count: Math.round(mins / 1440) });
  if (mins >= 60 && mins % 60 === 0) return ut('usage.helpers.duration.hours', { count: mins / 60 });
  return ut('usage.helpers.duration.minutes', { count: mins });
}

/**
 * 将配额窗口映射为自然本地化名称（真实 `windowDurationMins` 最高优先，绝不将 `primary` 误标为 5 小时）。
 */
export function formatQuotaWindowLabel(
  win: Pick<QuotaWindowDto, 'windowId' | 'label' | 'scopeModel'> & {
    readonly windowDurationMins?: number;
  },
): string {
  const byDuration = formatWindowDurationLabel(win.windowDurationMins);
  if (byDuration) {
    return byDuration;
  }

  const windowIdKey = win.windowId.trim().toLowerCase();
  if (windowIdKey && KNOWN_RAW_WINDOW_LABEL_KEYS[windowIdKey]) {
    return ut(KNOWN_RAW_WINDOW_LABEL_KEYS[windowIdKey]);
  }

  const labelTrimmed = win.label.trim();
  const labelKey = labelTrimmed.toLowerCase();
  if (labelKey && KNOWN_RAW_WINDOW_LABEL_KEYS[labelKey]) {
    return ut(KNOWN_RAW_WINDOW_LABEL_KEYS[labelKey]);
  }

  // 若服务端已提供可读本地化标题（非纯下划线技术标识符），直接使用
  if (labelTrimmed && !/^[a-z0-9_:-]+$/.test(labelTrimmed)) {
    return labelTrimmed;
  }

  const scopeModel = win.scopeModel.trim();
  if (scopeModel) {
    return ut('usage.helpers.windowLabels.modelQuota', { model: scopeModel });
  }

  return ut('usage.helpers.windowLabels.default');
}

/**
 * 格式化重置时间展示文案；无有效重置时间时明确显示「重置时间未知」。
 */
export function formatResetDisplay(resetsAtUnixMs: number, nowMs = Date.now()): string {
  const text = formatResetCountdown(resetsAtUnixMs, nowMs);
  return text || ut('usage.helpers.reset.unknown');
}

/**
 * 格式化详情页绝对重置时间（本地时区，如 `12 月 21 日 20:00`；未知时返回「重置时间未知」）。
 */
export function formatResetAbsoluteTime(resetsAtUnixMs: number): string {
  if (!Number.isFinite(resetsAtUnixMs) || resetsAtUnixMs <= 0) {
    return ut('usage.helpers.reset.unknown');
  }
  const d = new Date(resetsAtUnixMs);
  return ut('usage.helpers.reset.absoluteDate', {
    month: d.getMonth() + 1,
    day: d.getDate(),
    time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
  });
}

/**
 * 按模型组归集配额窗口（保留原始顺序；账号公共窗口 `groupId === ''` 归入无组标题段）。
 */
export function groupQuotaWindows(windows: readonly QuotaWindowDto[]): readonly QuotaWindowGroup[] {
  if (windows.length === 0) return [];
  const groups: Array<{ groupId: string; groupName: string; windows: QuotaWindowDto[] }> = [];
  const byKey = new Map<string, { groupId: string; groupName: string; windows: QuotaWindowDto[] }>();
  for (const win of windows) {
    const gid = (win.groupId || '').trim();
    const gName = (win.scopeModel || '').trim();
    const key = gid || gName || '';
    let bucket = byKey.get(key);
    if (!bucket) {
      bucket = {
        groupId: gid,
        groupName: gName || (gid ? gid : ''),
        windows: [],
      };
      byKey.set(key, bucket);
      groups.push(bucket);
    }
    bucket.windows.push(win);
  }
  return groups;
}

const MODEL_FAMILY_KEYWORDS = [
  'sonnet',
  'opus',
  'haiku',
  'gemini',
  'claude',
  'gpt',
  'codex',
  'spark',
  'grok',
  'deepseek',
  'qwen',
] as const;

function extractBareModelCandidates(modelId?: string | null): {
  readonly bareLower: string;
  readonly candidates: ReadonlySet<string>;
} {
  const raw = (modelId ?? '').trim().toLowerCase();
  if (!raw) return { bareLower: '', candidates: new Set() };
  const afterColon = raw.includes('::') ? raw.slice(raw.indexOf('::') + 2).trim() : raw;
  const afterSlash = afterColon.includes('/')
    ? afterColon.slice(afterColon.lastIndexOf('/') + 1).trim()
    : afterColon;
  const set = new Set<string>();
  if (raw) set.add(raw);
  if (afterColon) set.add(afterColon);
  if (afterSlash) set.add(afterSlash);
  return { bareLower: afterSlash || afterColon || raw, candidates: set };
}

function detectModelFamilies(text: string): readonly string[] {
  const lower = text.toLowerCase();
  const hits: string[] = [];
  for (const kw of MODEL_FAMILY_KEYWORDS) {
    const pattern = new RegExp(`(?:^|[^a-z0-9])${kw}(?:$|[^a-z0-9])`, 'i');
    if (pattern.test(lower) || lower.includes(kw)) {
      hits.push(kw);
    }
  }
  return hits;
}

function isWindowScopedToModelFamily(w: QuotaWindowDto): boolean {
  if (w.groupId.trim() || w.scopeModel.trim() || w.applicableModelIds.length > 0) {
    return true;
  }
  const idAndLabel = `${w.windowId} ${w.label}`.toLowerCase();
  return /\b(sonnet|opus|haiku|gemini|claude|gpt|spark)\b|_sonnet|_opus|_haiku/i.test(idAndLabel);
}

/**
 * 严格按当前选定模型筛选应展示的配额窗口分组：
 * - Antigravity：使用 Gemini 模型时仅返回 Gemini 组（剔除 Claude/GPT 组），使用 Claude/GPT 时仅返回 Claude/GPT 组；
 * - 其余多模型池引擎（如 Claude Code 的 `seven_day_sonnet` / `seven_day_opus`、或带 `applicableModelIds` 的分组）：
 *   仅返回公共窗口与命中当前模型的专属分组，绝不混入其他无关模型的配额池。
 */
export function selectApplicableQuotaWindowGroups(params: {
  readonly snapshot: ProviderQuotaSnapshotDto | null | undefined;
  readonly modelId?: string | null;
}): ApplicableQuotaWindowSelection {
  const { snapshot, modelId } = params;
  if (!snapshot || snapshot.windows.length === 0) {
    return { groups: [], matchedCurrentModel: false, filteredOutGroupCount: 0 };
  }

  const allGroups = groupQuotaWindows(snapshot.windows);
  const { bareLower, candidates } = extractBareModelCandidates(modelId);
  const publicWindows: QuotaWindowDto[] = [];
  const scopedWindows: QuotaWindowDto[] = [];
  for (const w of snapshot.windows) {
    if (isWindowScopedToModelFamily(w)) {
      scopedWindows.push(w);
    } else {
      publicWindows.push(w);
    }
  }

  if (scopedWindows.length === 0) {
    return { groups: allGroups, matchedCurrentModel: false, filteredOutGroupCount: 0 };
  }

  // 1. 优先精确命中 applicableModelIds
  let matchedScoped =
    candidates.size > 0
      ? scopedWindows.filter((w) =>
          w.applicableModelIds.some((id) => candidates.has(id.trim().toLowerCase())),
        )
      : [];

  // 2. Antigravity 专属分组归属（Claude / GPT 归 Claude/GPT 组，其余均归 Gemini 组）
  const isAntigravity =
    snapshot.providerId.trim().toLowerCase() === 'antigravity' ||
    snapshot.harnessKind === 'HARNESS_KIND_ANTIGRAVITY';
  if (isAntigravity && matchedScoped.length === 0) {
    const isClaudeOrGptGroup = (w: QuotaWindowDto) =>
      /claude|gpt/i.test(`${w.groupId} ${w.scopeModel} ${w.label}`);
    const isGeminiGroup = (w: QuotaWindowDto) =>
      /gemini/i.test(`${w.groupId} ${w.scopeModel} ${w.label}`);
    const hasExplicitModelMap = scopedWindows.some((w) => w.applicableModelIds.length > 0);
    if (bareLower) {
      const isClaudeOrGptModel =
        bareLower.includes('claude') ||
        bareLower.includes('sonnet') ||
        bareLower.includes('opus') ||
        bareLower.includes('haiku') ||
        bareLower.includes('gpt') ||
        /\bo[134](?:-|$)/i.test(bareLower);
      matchedScoped = isClaudeOrGptModel
        ? scopedWindows.filter(isClaudeOrGptGroup)
        : scopedWindows.filter(isGeminiGroup);
    } else if (!hasExplicitModelMap) {
      matchedScoped = scopedWindows.filter(isGeminiGroup);
    }
  }

  // 3. 通用模型家族匹配（如 Claude Code 的 seven_day_sonnet / seven_day_opus、多模型池分组等）
  if (matchedScoped.length === 0 && bareLower) {
    const modelFamilies = detectModelFamilies(bareLower);
    if (modelFamilies.length > 0) {
      const familySet = new Set(modelFamilies);
      matchedScoped = scopedWindows.filter((w) => {
        const winFamilies = detectModelFamilies(
          `${w.groupId} ${w.scopeModel} ${w.windowId} ${w.label}`,
        );
        if (winFamilies.length === 0) return false;
        return winFamilies.some((fam) => familySet.has(fam));
      });
    }
  }

  // 4. 组装结果：有匹配分组或公共窗口时严格排除无关模型池；仅当完全无法判定且无公共窗口时回退全部
  if (matchedScoped.length > 0) {
    const kept = [...publicWindows, ...matchedScoped];
    const groups = groupQuotaWindows(kept);
    const filteredOutGroupCount = Math.max(0, allGroups.length - groups.length);
    return { groups, matchedCurrentModel: true, filteredOutGroupCount };
  }

  if (publicWindows.length > 0) {
    const groups = groupQuotaWindows(publicWindows);
    const filteredOutGroupCount = Math.max(0, allGroups.length - groups.length);
    return { groups, matchedCurrentModel: false, filteredOutGroupCount };
  }

  return { groups: allGroups, matchedCurrentModel: false, filteredOutGroupCount: 0 };
}

/**
 * 按 `design/0066 §工作方式.2` 严格筛选最能代表当前模型的订阅剩余额度摘要：
 * - 仅取确认适用于当前模型的「公共窗口 ∪ 精确命中 `applicableModelIds` 的分组窗口」；
 * - 存在分组但模型归属不明（或旧版 Daemon 缺席 `windowsComplete`）时返回 `inspect_groups`（「查看额度」），绝不按子串猜组；
 * - 完整且未过期时按未舍入剩余量升序 → 较早已知重置时间 → 稳定 `windowId` 排序取首项。
 */
export function selectRepresentativeQuotaSummary(params: {
  readonly snapshot: ProviderQuotaSnapshotDto | null | undefined;
  readonly modelId?: string | null;
  readonly nowMs?: number;
  readonly ttlMs?: number;
}): RepresentativeQuotaSummary {
  const { snapshot, modelId, nowMs = Date.now() } = params;
  if (!snapshot) return { kind: 'none' };

  if (snapshot.supportKind === 'pay_as_you_go') {
    return { kind: 'pay_as_you_go', label: ut('usage.helpers.representative.payg') };
  }
  if (snapshot.supportKind === 'local_only') {
    return { kind: 'local_only', label: ut('usage.helpers.representative.localOnly') };
  }
  if (snapshot.fetchStatus === 'auth_expired') {
    return { kind: 'auth_expired', label: ut('usage.helpers.representative.authExpired') };
  }
  if (snapshot.fetchStatus === 'unavailable' && snapshot.windows.length === 0) {
    return { kind: 'unavailable', label: ut('usage.helpers.representative.unavailable') };
  }

  const planLabel = snapshot.planLabel.trim();
  const isStaleStatus =
    snapshot.fetchStatus === 'stale' ||
    snapshot.fetchStatus === 'rate_limited' ||
    snapshot.windowsComplete === false;

  if (snapshot.windows.length === 0) {
    return isStaleStatus
      ? { kind: 'stale', label: ut('usage.helpers.representative.stale'), planLabel }
      : { kind: 'unavailable', label: ut('usage.helpers.representative.unavailable') };
  }

  // 旧版 Daemon 未提供 windowsComplete 时不擅自下模型级单一余量结论，提示点击查看额度。
  if (snapshot.windowsComplete === null) {
    return { kind: 'inspect_groups', label: ut('usage.helpers.representative.inspectGroups'), planLabel };
  }

  const { bareLower: normModel, candidates: modelCandidates } = extractBareModelCandidates(modelId);
  const publicWindows: QuotaWindowDto[] = [];
  const groupedWindows: QuotaWindowDto[] = [];
  for (const w of snapshot.windows) {
    const hasGroup = Boolean(w.groupId.trim() || w.scopeModel.trim());
    if (!hasGroup) {
      publicWindows.push(w);
    } else {
      groupedWindows.push(w);
    }
  }

  let matchedGrouped =
    modelCandidates.size > 0
      ? groupedWindows.filter((w) =>
          w.applicableModelIds.some((id) => modelCandidates.has(id.trim().toLowerCase())),
        )
      : [];

  // Antigravity 分组匹配规则：若服务端未返回精确 applicableModelIds（或未精确命中），
  // 匹配 Claude/GPT 归入 Claude/GPT 额度组，其余一律归入 Gemini 额度组。
  const isAntigravity =
    snapshot.providerId.trim().toLowerCase() === 'antigravity' ||
    snapshot.harnessKind === 'HARNESS_KIND_ANTIGRAVITY';
  if (isAntigravity && groupedWindows.length > 0 && matchedGrouped.length === 0) {
    const isClaudeOrGptGroup = (w: QuotaWindowDto) =>
      /claude|gpt/i.test(`${w.groupId} ${w.scopeModel} ${w.label}`);
    const isGeminiGroup = (w: QuotaWindowDto) =>
      /gemini/i.test(`${w.groupId} ${w.scopeModel} ${w.label}`);
    const hasExplicitModelMap = groupedWindows.some((w) => w.applicableModelIds.length > 0);
    if (normModel) {
      const isClaudeOrGptModel =
        normModel.includes('claude') ||
        normModel.includes('sonnet') ||
        normModel.includes('opus') ||
        normModel.includes('haiku') ||
        normModel.includes('gpt') ||
        /\bo[134](?:-|$)/i.test(normModel);
      matchedGrouped = isClaudeOrGptModel
        ? groupedWindows.filter(isClaudeOrGptGroup)
        : groupedWindows.filter(isGeminiGroup);
    } else if (!hasExplicitModelMap) {
      matchedGrouped = groupedWindows.filter(isGeminiGroup);
    }
  }

  // 存在模型分组且当前模型未命中任何分组时，绝不按无依据子串猜组，回落「查看额度」。
  if (groupedWindows.length > 0 && matchedGrouped.length === 0 && publicWindows.length === 0) {
    return { kind: 'inspect_groups', label: ut('usage.helpers.representative.inspectGroups'), planLabel };
  }
  if (groupedWindows.length > 0 && matchedGrouped.length === 0 && normModel) {
    // 仅有无模型映射的分组且存在公共窗口时，若分组无归属说明仍不贸然以其他组替代；仅当无未归属分组或无模型限制时取公共窗口。
    const hasUnmappedGroups = groupedWindows.some((w) => w.applicableModelIds.length === 0);
    if (hasUnmappedGroups) {
      return { kind: 'inspect_groups', label: ut('usage.helpers.representative.inspectGroups'), planLabel };
    }
  }

  const applicable = [...publicWindows, ...matchedGrouped];
  if (applicable.length === 0) {
    return { kind: 'inspect_groups', label: ut('usage.helpers.representative.inspectGroups'), planLabel };
  }

  const hasPassedReset = applicable.some((w) => w.resetsAtUnixMs > 0 && w.resetsAtUnixMs <= nowMs);

  // 只要用户未点刷新且未跨过已知重置点，即使缓存超过默认 TTL 或处于 stale/rate_limited 仍稳态展示缓存余量（浮卡标明同步时间）。
  if (snapshot.windowsComplete === false || hasPassedReset) {
    return { kind: 'stale', label: ut('usage.helpers.representative.stale'), planLabel };
  }

  const sorted = [...applicable].sort((a, b) => {
    const remA = computeRemainingPercent(a.usedPercent);
    const remB = computeRemainingPercent(b.usedPercent);
    if (remA !== remB) return remA - remB;
    const resetA = a.resetsAtUnixMs > 0 ? a.resetsAtUnixMs : Number.MAX_SAFE_INTEGER;
    const resetB = b.resetsAtUnixMs > 0 ? b.resetsAtUnixMs : Number.MAX_SAFE_INTEGER;
    if (resetA !== resetB) return resetA - resetB;
    return a.windowId.localeCompare(b.windowId);
  });

  const tightest = sorted[0]!;
  const remPct = computeRemainingPercent(tightest.usedPercent);
  return {
    kind: 'window',
    window: tightest,
    planLabel,
    windowLabel: formatQuotaWindowLabel(tightest),
    remainingPercent: remPct,
    remainingText: formatRemainingPercent(tightest.usedPercent),
    statusLabel: getRemainingStatusText(tightest.usedPercent),
    severity: getQuotaSeverityMeta(tightest.usedPercent),
    emphasized: tightest.usedPercent >= 75,
  };
}

/**
 * 计算配额窗口重置倒计时文案（如 `2 小时 14 分后重置` / `周四 08:00 重置`）。
 */
export function formatResetCountdown(resetsAtUnixMs: number, nowMs = Date.now()): string {
  if (!Number.isFinite(resetsAtUnixMs) || resetsAtUnixMs <= 0) return '';
  const diffMs = resetsAtUnixMs - nowMs;
  if (diffMs <= 0) return ut('usage.helpers.reset.soon');

  const totalMins = Math.ceil(diffMs / 60_000);
  if (totalMins < 60) {
    return ut('usage.helpers.reset.minutes', { count: totalMins });
  }

  if (totalMins < 24 * 60) {
    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    return mins > 0
      ? ut('usage.helpers.reset.hoursMinutes', { hours, minutes: mins })
      : ut('usage.helpers.reset.hours', { count: hours });
  }

  const target = new Date(resetsAtUnixMs);
  const hhmm = `${pad2(target.getHours())}:${pad2(target.getMinutes())}`;
  if (totalMins < 7 * 24 * 60) {
    const weekday = ut(`usage.helpers.weekdays.${target.getDay()}`) || ut('usage.helpers.reset.thisWeek');
    return ut('usage.helpers.reset.weekdayAt', { weekday, time: hhmm });
  }

  return ut('usage.helpers.reset.dateAt', {
    month: target.getMonth() + 1,
    day: target.getDate(),
    time: hhmm,
  });
}

/**
 * 格式化数据新鲜度文案（`刚刚更新` / `更新于 X 分钟前` / `暂未刷新`）。
 */
export function formatFreshness(fetchedAtUnixMs: number, nowMs = Date.now()): string {
  if (!Number.isFinite(fetchedAtUnixMs) || fetchedAtUnixMs <= 0) {
    return ut('usage.helpers.freshness.never');
  }
  const diffSec = Math.max(0, Math.floor((nowMs - fetchedAtUnixMs) / 1000));
  if (diffSec < 60) return ut('usage.helpers.freshness.justNow');
  const diffMins = Math.floor(diffSec / 60);
  if (diffMins < 60) return ut('usage.helpers.freshness.minutesAgo', { count: diffMins });
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return ut('usage.helpers.freshness.hoursAgo', { count: diffHours });
  const diffDays = Math.floor(diffHours / 24);
  return ut('usage.helpers.freshness.daysAgo', { count: diffDays });
}

/**
 * 计算剩余冷却分钟数（冷却已过返回 `0`）。
 */
export function formatCooldownMinutes(cooldownUntilUnixMs: number, nowMs = Date.now()): number {
  if (!Number.isFinite(cooldownUntilUnixMs) || cooldownUntilUnixMs <= nowMs) return 0;
  return Math.max(1, Math.ceil((cooldownUntilUnixMs - nowMs) / 60_000));
}

/**
 * 计算单个助手距离下次允许手动点击刷新的剩余毫秒数：
 * 同时遵守 1 分钟人工刷新间隔与服务端下发的硬冷却/429 退避截止时间（取较晚者）。
 */
export function resolveManualRefreshCooldownMs(
  snapshot:
    | Pick<ProviderQuotaSnapshotDto, 'fetchedAtUnixMs' | 'cooldownUntilUnixMs'>
    | null
    | undefined,
  nowMs = Date.now(),
): number {
  if (!snapshot) return 0;
  const minManualUntil =
    Number.isFinite(snapshot.fetchedAtUnixMs) && snapshot.fetchedAtUnixMs > 0
      ? snapshot.fetchedAtUnixMs + QUOTA_MANUAL_REFRESH_COOLDOWN_MS
      : 0;
  const serverUntil =
    Number.isFinite(snapshot.cooldownUntilUnixMs) && snapshot.cooldownUntilUnixMs > 0
      ? snapshot.cooldownUntilUnixMs
      : 0;
  const effectiveUntil = Math.max(minManualUntil, serverUntil);
  return effectiveUntil > nowMs ? effectiveUntil - nowMs : 0;
}

/**
 * 将剩余冷却毫秒数格式化为紧凑或完整倒计时（`< 60s` 按秒展示，`>= 60s` 按分钟向上取整）。
 */
export function formatCooldownRemaining(remainingMs: number, compact = false): string {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return '';
  if (remainingMs < 60_000) {
    const secs = Math.max(1, Math.ceil(remainingMs / 1000));
    return compact ? `${secs}s` : ut('usage.helpers.cooldown.seconds', { count: secs });
  }
  const mins = Math.max(1, Math.ceil(remainingMs / 60_000));
  return compact ? `${mins}m` : ut('usage.helpers.cooldown.minutes', { count: mins });
}

/**
 * 构造限流降级自然说明（遵循 `design/0056 §三.5`）。
 */
export function buildRateLimitNotice(cooldownUntilUnixMs: number, nowMs = Date.now()): string {
  const mins = formatCooldownMinutes(cooldownUntilUnixMs, nowMs);
  return ut('usage.helpers.cooldown.rateLimitNotice', { mins: mins > 0 ? mins : 1 });
}

/**
 * 根据已用百分比返回三段语义色阶元数据：
 * `< 70%` 主色（`--primary`）、`70%–89%` 熟琥珀（`--verdor-amber`）、`>= 90%` 朱砂红（`--destructive`）。
 */
export function getQuotaSeverityMeta(usedPercent: number): QuotaSeverityMeta {
  const pct = clampPercent(usedPercent);
  const trackVar = 'color-mix(in srgb, var(--muted-foreground) 16%, transparent)';

  if (pct >= 90) {
    return {
      tier: 'critical',
      strokeVar: 'var(--destructive)',
      trackVar,
      textClass: 'text-destructive',
      badgeClass: 'bg-destructive/12 text-destructive',
      barClass: 'bg-destructive',
    };
  }
  if (pct >= 70) {
    return {
      tier: 'warning',
      strokeVar: 'var(--verdor-amber)',
      trackVar,
      textClass: 'text-[var(--verdor-amber)]',
      badgeClass: 'bg-[var(--verdor-amber)]/12 text-[var(--verdor-amber)]',
      barClass: 'bg-[var(--verdor-amber)]',
    };
  }
  return {
    tier: 'normal',
    strokeVar: 'var(--primary)',
    trackVar,
    textClass: 'text-emphasis',
    badgeClass: 'bg-emphasis/10 text-emphasis',
    barClass: 'bg-primary',
  };
}

/**
 * 根据消耗节奏与已用百分比返回自然节奏微标（`节奏平稳` / `消耗偏快` / `接近上限` / `已达上限`）。
 */
export function getQuotaPacingMeta(
  pacing: QuotaPacingStateDto,
  usedPercent: number,
): QuotaPacingMeta {
  const pct = clampPercent(usedPercent);
  if (pct >= 100) {
    return {
      label: ut('usage.helpers.pacing.exhausted'),
      badgeClass: 'bg-destructive/12 text-destructive',
    };
  }
  if (pct >= 90 || pacing === 'critical') {
    return {
      label: ut('usage.helpers.pacing.critical'),
      badgeClass: 'bg-destructive/12 text-destructive',
    };
  }
  if (pacing === 'fast') {
    return {
      label: ut('usage.helpers.pacing.fast'),
      badgeClass: 'bg-[var(--verdor-amber)]/12 text-[var(--verdor-amber)]',
    };
  }
  return {
    label: ut('usage.helpers.pacing.steady'),
    badgeClass: 'bg-emphasis/10 text-emphasis',
  };
}

/**
 * 将后端采集来源标识翻译为自然说明。
 */
export function formatDataSourceLabel(dataSource: string): string {
  switch (dataSource.trim().toLowerCase()) {
    case 'live_stream':
      return ut('usage.helpers.dataSource.live_stream');
    case 'rpc':
      return ut('usage.helpers.dataSource.rpc');
    case 'cli_usage':
      return ut('usage.helpers.dataSource.cli_usage');
    case 'oauth_api':
      return ut('usage.helpers.dataSource.oauth_api');
    case 'cache':
      return ut('usage.helpers.dataSource.cache');
    case 'local':
      return ut('usage.helpers.dataSource.local');
    default:
      return ut('usage.helpers.dataSource.default');
  }
}

/**
 * 格式化有界时间范围键为界面标签（今天 / 昨天 / 近 24 小时 / 近 7 天 / 近 30 天）。
 */
export function formatUsageRangeLabel(range: UsageTimeRangeKey): string {
  switch (range) {
    case 'today':
      return ut('usage.helpers.range.today');
    case 'yesterday':
      return ut('usage.helpers.range.yesterday');
    case '24h':
      return ut('usage.helpers.range.24h');
    case '30d':
      return ut('usage.helpers.range.30d');
    case '7d':
    default:
      return ut('usage.helpers.range.7d');
  }
}

/**
 * 将 `YYYY-MM-DD` 日期键或 `YYYY-MM-DDTHH:mm` 小时桶键格式化为简洁横轴刻度（如 `12/08` 或 `14:00`）。
 */
export function formatDayKeyShort(dayKey: string): string {
  const tIdx = dayKey.indexOf('T');
  if (tIdx > 0) {
    return dayKey.slice(tIdx + 1);
  }
  const parts = dayKey.split('-');
  if (parts.length === 3) {
    return `${parts[1]}/${parts[2]}`;
  }
  return dayKey;
}

/**
 * 将 `YYYY-MM-DD` 日期键或 `YYYY-MM-DDTHH:mm` 小时桶键格式化为悬浮卡标题（如 `12 月 8 日` 或 `12 月 8 日 14:00`）。
 */
export function formatDayKeyFull(dayKey: string): string {
  const tIdx = dayKey.indexOf('T');
  const datePart = tIdx > 0 ? dayKey.slice(0, tIdx) : dayKey;
  const timePart = tIdx > 0 ? dayKey.slice(tIdx + 1) : '';
  const parts = datePart.split('-');
  if (parts.length === 3) {
    const month = Number(parts[1]);
    const day = Number(parts[2]);
    if (Number.isFinite(month) && Number.isFinite(day)) {
      if (timePart) {
        return ut('usage.helpers.dayHourFull', { month, day, time: timePart });
      }
      return ut('usage.helpers.dayFull', { month, day });
    }
  }
  return dayKey;
}

/**
 * 格式化会话最近更新时间（用于右侧详情的高消耗对话列表）。
 */
export function formatSessionUpdatedLabel(updatedUnixMs: number, nowMs = Date.now()): string {
  if (!Number.isFinite(updatedUnixMs) || updatedUnixMs <= 0) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - updatedUnixMs) / 1000));
  if (diffSec < 60) return ut('usage.helpers.sessionUpdated.justNow');
  const diffMins = Math.floor(diffSec / 60);
  if (diffMins < 60) return ut('usage.helpers.sessionUpdated.minutesAgo', { count: diffMins });
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return ut('usage.helpers.sessionUpdated.hoursAgo', { count: diffHours });
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return ut('usage.helpers.sessionUpdated.daysAgo', { count: diffDays });
  const d = new Date(updatedUnixMs);
  return ut('usage.helpers.sessionUpdated.date', { month: d.getMonth() + 1, day: d.getDate() });
}

/**
 * 将已登录助手列表拆分为「实时订阅额度」与「按量与本地记录」两个视觉轨道。
 */
export function partitionProviderSnapshots(
  providers: readonly ProviderQuotaSnapshotDto[],
): PartitionedProviderSnapshots {
  const livePlan: ProviderQuotaSnapshotDto[] = [];
  const localOrPayg: ProviderQuotaSnapshotDto[] = [];
  for (const item of providers) {
    if (item.supportKind === 'live_plan') {
      // 订阅剩余额度区仅呈现具备有效窗口的已登录卡片；未登录/鉴权失效或探测失败无窗口项不在总览刷出失败卡片。
      if (
        item.fetchStatus === 'auth_expired' ||
        (item.fetchStatus === 'unavailable' && item.windows.length === 0)
      ) {
        if (sumUsageTokens(item.rangeLocalUsage) > 0 || item.rangeTurnCount > 0) {
          localOrPayg.push(item);
        }
        continue;
      }
      livePlan.push(item);
    } else {
      localOrPayg.push(item);
    }
  }
  return { livePlan, localOrPayg };
}

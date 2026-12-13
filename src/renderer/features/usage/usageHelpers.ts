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
  readonly label: '节奏平稳' | '消耗偏快' | '接近上限' | '已达上限';
  readonly badgeClass: string;
}

/** 分组后的已登录助手快照集合。 */
export interface PartitionedProviderSnapshots {
  readonly livePlan: readonly ProviderQuotaSnapshotDto[];
  readonly localOrPayg: readonly ProviderQuotaSnapshotDto[];
}

// ==============================
// 私有窗口键与星期映射表
// ==============================

const KNOWN_RAW_WINDOW_LABELS: Readonly<Record<string, string>> = {
  five_hour: '5 小时窗口',
  '5h': '5 小时窗口',
  primary: '5 小时窗口',
  seven_day: '本周额度',
  '7d': '本周额度',
  secondary: '本周额度',
  seven_day_sonnet: 'Sonnet 本周',
  seven_day_opus: 'Opus 本周',
  monthly_premium: '本月优质请求',
  premium_interactions: '本月优质请求',
};

const WEEKDAY_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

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
 * 将配额窗口映射为自然中文名称，确保绝不暴露 `five_hour` / `seven_day` / `primary` 等原始键名。
 */
export function formatQuotaWindowLabel(
  win: Pick<QuotaWindowDto, 'windowId' | 'label' | 'scopeModel'>,
): string {
  const windowIdKey = win.windowId.trim().toLowerCase();
  if (windowIdKey && KNOWN_RAW_WINDOW_LABELS[windowIdKey]) {
    return KNOWN_RAW_WINDOW_LABELS[windowIdKey];
  }

  const labelTrimmed = win.label.trim();
  const labelKey = labelTrimmed.toLowerCase();
  if (labelKey && KNOWN_RAW_WINDOW_LABELS[labelKey]) {
    return KNOWN_RAW_WINDOW_LABELS[labelKey];
  }

  // 若服务端已提供可读本地化标题（非纯下划线技术标识符），直接使用
  if (labelTrimmed && !/^[a-z0-9_]+$/.test(labelTrimmed)) {
    return labelTrimmed;
  }

  const scopeModel = win.scopeModel.trim();
  if (scopeModel) {
    return `${scopeModel} 额度`;
  }

  return '剩余额度';
}

/**
 * 计算配额窗口重置倒计时文案（如 `2 小时 14 分后重置` / `周四 08:00 重置`）。
 */
export function formatResetCountdown(resetsAtUnixMs: number, nowMs = Date.now()): string {
  if (!Number.isFinite(resetsAtUnixMs) || resetsAtUnixMs <= 0) return '';
  const diffMs = resetsAtUnixMs - nowMs;
  if (diffMs <= 0) return '即将重置';

  const totalMins = Math.ceil(diffMs / 60_000);
  if (totalMins < 60) {
    return `${totalMins} 分钟后重置`;
  }

  if (totalMins < 24 * 60) {
    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    return mins > 0 ? `${hours} 小时 ${mins} 分后重置` : `${hours} 小时后重置`;
  }

  const target = new Date(resetsAtUnixMs);
  const hhmm = `${pad2(target.getHours())}:${pad2(target.getMinutes())}`;
  if (totalMins < 7 * 24 * 60) {
    const weekday = WEEKDAY_ZH[target.getDay()] ?? '本周';
    return `${weekday} ${hhmm} 重置`;
  }

  return `${target.getMonth() + 1} 月 ${target.getDate()} 日 ${hhmm} 重置`;
}

/**
 * 格式化数据新鲜度文案（`刚刚更新` / `更新于 X 分钟前` / `暂未刷新`）。
 */
export function formatFreshness(fetchedAtUnixMs: number, nowMs = Date.now()): string {
  if (!Number.isFinite(fetchedAtUnixMs) || fetchedAtUnixMs <= 0) return '暂未刷新';
  const diffSec = Math.max(0, Math.floor((nowMs - fetchedAtUnixMs) / 1000));
  if (diffSec < 60) return '刚刚更新';
  const diffMins = Math.floor(diffSec / 60);
  if (diffMins < 60) return `更新于 ${diffMins} 分钟前`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `更新于 ${diffHours} 小时前`;
  const diffDays = Math.floor(diffHours / 24);
  return `更新于 ${diffDays} 天前`;
}

/**
 * 计算剩余冷却分钟数（冷却已过返回 `0`）。
 */
export function formatCooldownMinutes(cooldownUntilUnixMs: number, nowMs = Date.now()): number {
  if (!Number.isFinite(cooldownUntilUnixMs) || cooldownUntilUnixMs <= nowMs) return 0;
  return Math.max(1, Math.ceil((cooldownUntilUnixMs - nowMs) / 60_000));
}

/**
 * 构造限流降级自然中文说明（遵循 `design/0056 §三.5`）。
 */
export function buildRateLimitNotice(cooldownUntilUnixMs: number, nowMs = Date.now()): string {
  const mins = formatCooldownMinutes(cooldownUntilUnixMs, nowMs);
  if (mins > 0) {
    return `查询过于频繁，已保留上次记录，将于 ${mins} 分钟后可再次刷新`;
  }
  return '查询过于频繁，已保留上次记录，将于 1 分钟后可再次刷新';
}

/**
 * 根据已用百分比返回三段语义色阶元数据：
 * `< 70%` 纸墨绿（`--primary`）、`70%–89%` 熟琥珀（`--verdor-amber`）、`>= 90%` 朱砂红（`--destructive`）。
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
    textClass: 'text-primary',
    badgeClass: 'bg-primary/10 text-primary',
    barClass: 'bg-primary',
  };
}

/**
 * 根据消耗节奏与已用百分比返回自然中文节奏微标（`节奏平稳` / `消耗偏快` / `接近上限` / `已达上限`）。
 */
export function getQuotaPacingMeta(
  pacing: QuotaPacingStateDto,
  usedPercent: number,
): QuotaPacingMeta {
  const pct = clampPercent(usedPercent);
  if (pct >= 100) {
    return {
      label: '已达上限',
      badgeClass: 'bg-destructive/12 text-destructive',
    };
  }
  if (pct >= 90 || pacing === 'critical') {
    return {
      label: '接近上限',
      badgeClass: 'bg-destructive/12 text-destructive',
    };
  }
  if (pacing === 'fast') {
    return {
      label: '消耗偏快',
      badgeClass: 'bg-[var(--verdor-amber)]/12 text-[var(--verdor-amber)]',
    };
  }
  return {
    label: '节奏平稳',
    badgeClass: 'bg-primary/10 text-primary',
  };
}

/**
 * 将后端采集来源标识翻译为自然中文说明。
 */
export function formatDataSourceLabel(dataSource: string): string {
  switch (dataSource.trim().toLowerCase()) {
    case 'live_stream':
      return '实时同步于对话中';
    case 'rpc':
      return '来自助手实时查询';
    case 'oauth_api':
      return '来自订阅服务实时查询';
    case 'cache':
      return '保留自上次同步记录';
    case 'local':
      return '来自本机使用记录';
    default:
      return '已同步';
  }
}

/**
 * 格式化时间范围键为界面标签。
 */
export function formatUsageRangeLabel(range: UsageTimeRangeKey): string {
  switch (range) {
    case '30d':
      return '近 30 天';
    case 'all':
      return '全部';
    case '7d':
    default:
      return '近 7 天';
  }
}

/**
 * 将 `YYYY-MM-DD` 日期键格式化为简洁横轴刻度（如 `12/08`）。
 */
export function formatDayKeyShort(dayKey: string): string {
  const parts = dayKey.split('-');
  if (parts.length === 3) {
    return `${parts[1]}/${parts[2]}`;
  }
  return dayKey;
}

/**
 * 将 `YYYY-MM-DD` 日期键格式化为悬浮卡标题（如 `12 月 8 日`）。
 */
export function formatDayKeyFull(dayKey: string): string {
  const parts = dayKey.split('-');
  if (parts.length === 3) {
    const month = Number(parts[1]);
    const day = Number(parts[2]);
    if (Number.isFinite(month) && Number.isFinite(day)) {
      return `${month} 月 ${day} 日`;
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
  if (diffSec < 60) return '刚刚';
  const diffMins = Math.floor(diffSec / 60);
  if (diffMins < 60) return `${diffMins} 分钟前`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours} 小时前`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays} 天前`;
  const d = new Date(updatedUnixMs);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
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
      livePlan.push(item);
    } else {
      localOrPayg.push(item);
    }
  }
  return { livePlan, localOrPayg };
}

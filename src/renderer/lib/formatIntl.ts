/**
 * `[Renderer]` 基于浏览器原生 `Intl` API 的零依赖日期、相对时间与数字本地化格式化工具。
 *
 * @remarks
 * 严格遵守 `design/0080 §4.3` 与 `spec/0011`：严禁引入 `moment`/`dayjs` 等外部日期库，
 * 统一封装 `Intl.RelativeTimeFormat`、`Intl.DateTimeFormat` 与 `Intl.NumberFormat`，
 * 默认读取 {@link getActiveRendererLocale} 随语言热切实时响应。
 *
 * @packageDocumentation
 */

import { getActiveRendererLocale } from '@/i18n';

// ==============================
// 私有 Intl 格式化器缓存
// ==============================

const MAX_FORMATTER_CACHE_SIZE = 64;
const rtfCache = new Map<string, Intl.RelativeTimeFormat>();
const dtfCache = new Map<string, Intl.DateTimeFormat>();
const nfCache = new Map<string, Intl.NumberFormat>();

function resolveTargetLocale(locale?: string): string {
  const trimmed = locale?.trim();
  return trimmed || getActiveRendererLocale();
}

function getOrSetCache<T>(cache: Map<string, T>, key: string, factory: () => T): T {
  const hit = cache.get(key);
  if (hit) return hit;
  if (cache.size >= MAX_FORMATTER_CACHE_SIZE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  const created = factory();
  cache.set(key, created);
  return created;
}

// ==============================
// 导出相对时间、日期时间与数字格式化函数
// ==============================

/**
 * 使用 `Intl.RelativeTimeFormat` 将 Unix 毫秒时间戳格式化为本地化相对时间字符串。
 *
 * @param timestampMs - 目标 Unix 毫秒时间戳
 * @param options - 可选语言覆盖、参考当前时间毫秒数与展示风格
 * @returns 本地化相对时间文本（无效时间戳返回空串）
 */
export function formatRelativeTimeIntl(
  timestampMs: number,
  options?: {
    readonly locale?: string;
    readonly nowMs?: number;
    readonly style?: Intl.RelativeTimeFormatStyle;
  },
): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '';
  const locale = resolveTargetLocale(options?.locale);
  const style = options?.style ?? 'long';
  const nowMs = options?.nowMs ?? Date.now();
  const diffSec = Math.round((timestampMs - nowMs) / 1000);
  const absSec = Math.abs(diffSec);

  const formatter = getOrSetCache(
    rtfCache,
    `${locale}|${style}`,
    () => new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style }),
  );

  if (absSec < 45) {
    return formatter.format(0, 'second');
  }
  if (absSec < 3600) {
    return formatter.format(Math.round(diffSec / 60), 'minute');
  }
  if (absSec < 86_400) {
    return formatter.format(Math.round(diffSec / 3600), 'hour');
  }
  if (absSec < 2_592_000) {
    return formatter.format(Math.round(diffSec / 86_400), 'day');
  }
  if (absSec < 31_536_000) {
    return formatter.format(Math.round(diffSec / 2_592_000), 'month');
  }
  return formatter.format(Math.round(diffSec / 31_536_000), 'year');
}

/**
 * 使用 `Intl.DateTimeFormat` 格式化日期与时间。
 */
export function formatDateTimeIntl(
  value: number | Date,
  options?: Intl.DateTimeFormatOptions & { readonly locale?: string },
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const { locale: rawLocale, ...intlOptions } = options ?? {};
  const locale = resolveTargetLocale(rawLocale);
  const effectiveOptions: Intl.DateTimeFormatOptions =
    Object.keys(intlOptions).length > 0
      ? intlOptions
      : { dateStyle: 'medium', timeStyle: 'short' };
  const cacheKey = `${locale}|${JSON.stringify(effectiveOptions)}`;
  const formatter = getOrSetCache(
    dtfCache,
    cacheKey,
    () => new Intl.DateTimeFormat(locale, effectiveOptions),
  );
  return formatter.format(date);
}

/**
 * 使用 `Intl.DateTimeFormat` 仅格式化日期部分。
 */
export function formatDateIntl(
  value: number | Date,
  options?: Intl.DateTimeFormatOptions & { readonly locale?: string },
): string {
  return formatDateTimeIntl(value, { dateStyle: 'medium', ...options });
}

/**
 * 使用 `Intl.DateTimeFormat` 仅格式化时间部分。
 */
export function formatTimeIntl(
  value: number | Date,
  options?: Intl.DateTimeFormatOptions & { readonly locale?: string },
): string {
  return formatDateTimeIntl(value, { timeStyle: 'short', ...options });
}

interface ParsedLocalizedTime {
  readonly date: Date;
  readonly hasTime: boolean;
}

const ISO_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_DATE_TIME_STR_RE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;
const ISO_WITH_TZ_STR_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i;

function parseLocalizedTimeInput(raw?: string | number | null): ParsedLocalizedTime | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    const ms = raw < 1e11 ? raw * 1000 : raw;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : { date: d, hasTime: true };
  }
  const s = (raw ?? '').trim();
  if (!s) return null;

  const dateOnly = ISO_DATE_ONLY_RE.exec(s);
  if (dateOnly) {
    const dt = new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
    return Number.isNaN(dt.getTime()) ? null : { date: dt, hasTime: false };
  }

  if (ISO_WITH_TZ_STR_RE.test(s)) {
    const normalized = s.replace(/(\.\d{3})\d+(?=(?:Z|[+-]\d{2}:?\d{2})$)/i, '$1');
    const ms = Date.parse(normalized);
    if (!Number.isNaN(ms)) {
      return { date: new Date(ms), hasTime: true };
    }
  }

  const localDT = LOCAL_DATE_TIME_STR_RE.exec(s);
  if (localDT) {
    const dt = new Date(
      Number(localDT[1]),
      Number(localDT[2]) - 1,
      Number(localDT[3]),
      Number(localDT[4]),
      Number(localDT[5]),
      localDT[6] ? Number(localDT[6]) : 0,
    );
    return Number.isNaN(dt.getTime()) ? null : { date: dt, hasTime: true };
  }

  return null;
}

/**
 * 将 RFC3339 / ISO-8601 或日期字符串转换为用户本地时区，并按目标语言格式化为日期时间文本
 * （如 `zh-CN` 为 `2026年12月31日 15:44`，`en-US` 为 `Dec 31, 2026, 3:44 PM`）；纯日期输入仅渲染日期。
 */
export function formatLocalizedDateTimeString(
  raw?: string | number | null,
  locale?: string,
): string {
  const parsed = parseLocalizedTimeInput(raw);
  if (!parsed) return typeof raw === 'string' ? raw.trim() : '';
  if (!parsed.hasTime) {
    return formatDateIntl(parsed.date, { locale });
  }
  return formatDateTimeIntl(parsed.date, { locale, dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * 将 RFC3339 / ISO-8601 或日期字符串转换为用户本地时区，并按目标语言格式化为日期文本
 * （如 `zh-CN` 为 `2026年12月31日`，`en-US` 为 `Dec 31, 2026`）。
 */
export function formatLocalizedDateString(
  raw?: string | number | null,
  locale?: string,
): string {
  const parsed = parseLocalizedTimeInput(raw);
  if (!parsed) return typeof raw === 'string' ? raw.trim() : '';
  return formatDateIntl(parsed.date, { locale });
}

/**
 * 将日志行 UTC ISO 时间戳转换为用户本地时区并按目标语言格式化为时分秒文本。
 */
export function formatLocalizedLogTimeString(
  isoRaw?: string | null,
  locale?: string,
  fallback?: string,
): string {
  const parsed = parseLocalizedTimeInput(isoRaw);
  if (!parsed) return (fallback ?? isoRaw ?? '').trim();
  return formatTimeIntl(parsed.date, { locale, timeStyle: 'medium' });
}

/**
 * 返回适合悬停 `title` 提示的完整本地日期时间（含秒）。
 */
export function formatLocalizedDateTimeTooltip(
  raw?: string | number | null,
  locale?: string,
): string {
  const parsed = parseLocalizedTimeInput(raw);
  if (!parsed) return typeof raw === 'string' ? raw.trim() : '';
  if (!parsed.hasTime) {
    return formatDateIntl(parsed.date, { locale });
  }
  return formatDateTimeIntl(parsed.date, { locale, dateStyle: 'medium', timeStyle: 'medium' });
}

/**
 * 使用 `Intl.NumberFormat` 格式化标准数字（含千分位与小数位控制）。
 */
export function formatNumberIntl(
  value: number,
  options?: Intl.NumberFormatOptions & { readonly locale?: string },
): string {
  if (!Number.isFinite(value)) return '0';
  const { locale: rawLocale, ...intlOptions } = options ?? {};
  const locale = resolveTargetLocale(rawLocale);
  const cacheKey = `${locale}|${JSON.stringify(intlOptions)}`;
  const formatter = getOrSetCache(
    nfCache,
    cacheKey,
    () => new Intl.NumberFormat(locale, intlOptions),
  );
  return formatter.format(value);
}

/**
 * 使用 `Intl.NumberFormat({ notation: 'compact' })` 格式化紧凑计数（如 `1.2K` / `1.2万`）。
 */
export function formatCompactNumberIntl(value: number, locale?: string): string {
  return formatNumberIntl(value, {
    locale,
    notation: 'compact',
    maximumFractionDigits: 1,
  });
}

/**
 * 使用 `Intl.NumberFormat({ style: 'percent' })` 将 `[0, 1]` 比例格式化为百分比。
 */
export function formatPercentIntl(
  ratio: number,
  options?: { readonly locale?: string; readonly maximumFractionDigits?: number },
): string {
  return formatNumberIntl(ratio, {
    locale: options?.locale,
    style: 'percent',
    maximumFractionDigits: options?.maximumFractionDigits ?? 0,
  });
}

/**
 * `[Renderer]` 自动化管理视图辅助工具：触发类型、运行状态中文映射与时间/时区格式化（`spec/0007`）。
 *
 * @remarks
 * 面向用户的展示文案严禁暴露底层协议或数据库术语，统一采用自然中文与中文引号「」。
 */

import type {
  AutomationRunStateDto,
  AutomationScheduleDto,
  AutomationTimeRuleDto,
  AutomationTriggerKindDto,
} from '@shared/types/index';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';

function at(key: string, options?: Record<string, unknown>): string {
  return rendererI18n.t(`market:${key}`, {
    lng: getActiveRendererLocale(),
    ...options,
  });
}

// ==============================
// 触发类型与状态展示映射
// ==============================

/** 自动化触发类型的完整本地化展示名称映射（通过 getter 实时跟随当前界面语种）。 */
export const TRIGGER_KIND_LABEL: Readonly<Record<AutomationTriggerKindDto, string>> = {
  get time() {
    return at('automation.helpers.triggerLabel.time');
  },
  get manual() {
    return at('automation.helpers.triggerLabel.manual');
  },
  get git() {
    return at('automation.helpers.triggerLabel.git');
  },
  get webhook() {
    return at('automation.helpers.triggerLabel.webhook');
  },
};

/** 自动化触发类型的紧凑短徽标文案映射（通过 getter 实时跟随当前界面语种）。 */
export const TRIGGER_KIND_SHORT_LABEL: Readonly<Record<AutomationTriggerKindDto, string>> = {
  get time() {
    return at('automation.helpers.triggerShort.time');
  },
  get manual() {
    return at('automation.helpers.triggerShort.manual');
  },
  get git() {
    return at('automation.helpers.triggerShort.git');
  },
  get webhook() {
    return at('automation.helpers.triggerShort.webhook');
  },
};

/** 自动化运行状态对应的语义视觉色调枚举。 */
export type AutomationRunStatusTone = 'primary' | 'amber' | 'destructive' | 'muted' | 'lapis';

/** 单条运行记录的状态展示元信息（文案、语义色调与是否处于活跃运行中）。 */
export interface RunStatusPresentation {
  /** 面向用户的本地化状态标签。 */
  readonly label: string;
  /** 对应的设计令牌色调。 */
  readonly tone: AutomationRunStatusTone;
  /** 是否仍处于运行或重试等待中的活跃状态。 */
  readonly active: boolean;
}

/** 将自动化运行状态映射为本地化文案与语义色调。 */
export function getRunStatusPresentation(state: AutomationRunStateDto | string): RunStatusPresentation {
  switch (state) {
    case 'claimed':
    case 'dispatching':
    case 'running':
      return { label: at('automation.helpers.runState.running'), tone: 'primary', active: true };
    case 'retry_wait':
      return { label: at('automation.helpers.runState.retry_wait'), tone: 'amber', active: true };
    case 'succeeded':
      return { label: at('automation.helpers.runState.succeeded'), tone: 'lapis', active: false };
    case 'failed':
      return { label: at('automation.helpers.runState.failed'), tone: 'destructive', active: false };
    case 'skipped':
      return { label: at('automation.helpers.runState.skipped'), tone: 'muted', active: false };
    case 'missed':
      return { label: at('automation.helpers.runState.missed'), tone: 'amber', active: false };
    case 'cancelled':
      return { label: at('automation.helpers.runState.cancelled'), tone: 'muted', active: false };
    default:
      return { label: at('automation.helpers.runState.unknown'), tone: 'amber', active: false };
  }
}

const COMMON_TIMEZONE_VALUES = [
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Asia/Hong_Kong',
  'UTC',
  'America/Los_Angeles',
  'America/New_York',
  'Europe/London',
  'Europe/Berlin',
] as const;

/** 常用 IANA 时区候选列表（结合当前设备本地时区自动补全，label 随当前界面语言动态求值）。 */
export const COMMON_TIMEZONES: readonly { readonly value: string; readonly label: string }[] =
  COMMON_TIMEZONE_VALUES.map((value) => ({
    value,
    get label() {
      return at(`automation.helpers.timezones.${value}`);
    },
  }));

/** 获取当前浏览器环境的 IANA 时区名称，缺失时回退为 `Asia/Shanghai`。 */
export function resolveLocalTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && tz.trim().length > 0) return tz;
  } catch {
    // 忽略受限环境异常
  }
  return 'Asia/Shanghai';
}

/** 将 Unix 毫秒时间戳格式化为可读的本地日期时间字符串。 */
export function formatAutomationTimestamp(unixMs: number, timezone?: string): string {
  if (!Number.isFinite(unixMs) || unixMs <= 0) return at('automation.helpers.noTimestamp');
  const locale = getActiveRendererLocale();
  try {
    const formatter = new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      ...(timezone ? { timeZone: timezone } : {}),
    });
    return formatter.format(new Date(unixMs));
  } catch {
    return new Date(unixMs).toLocaleString(locale, { hour12: false });
  }
}

/** 将毫秒耗时格式化为人类可读文本。 */
export function formatAutomationDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return at('automation.helpers.duration.subSecond');
  }
  if (durationMs < 1000) {
    return at('automation.helpers.duration.ms', { count: Math.round(durationMs) });
  }
  const totalSeconds = Math.round(durationMs / 1000);
  if (totalSeconds < 60) {
    return at('automation.helpers.duration.seconds', { count: totalSeconds });
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) {
    return seconds > 0
      ? at('automation.helpers.duration.minutesSeconds', { minutes, seconds })
      : at('automation.helpers.duration.minutes', { count: minutes });
  }
  const hours = Math.floor(minutes / 60);
  const remMin = minutes % 60;
  return remMin > 0
    ? at('automation.helpers.duration.hoursMinutes', { hours, minutes: remMin })
    : at('automation.helpers.duration.hours', { count: hours });
}

/** 将间隔秒数转为自然描述。 */
export function formatEverySeconds(everySeconds: number): string {
  if (!Number.isFinite(everySeconds) || everySeconds <= 0) {
    return at('automation.helpers.every.unset');
  }
  if (everySeconds % 86400 === 0) {
    return at('automation.helpers.every.days', { count: everySeconds / 86400 });
  }
  if (everySeconds % 3600 === 0) {
    return at('automation.helpers.every.hours', { count: everySeconds / 3600 });
  }
  if (everySeconds % 60 === 0) {
    return at('automation.helpers.every.minutes', { count: everySeconds / 60 });
  }
  return at('automation.helpers.every.seconds', { count: everySeconds });
}

/** 生成定时规则的一行摘要。 */
export function summarizeTimeRule(rule?: AutomationTimeRuleDto): string {
  if (!rule) return at('automation.helpers.summary.timeRuleUnset');
  const tz = rule.timezone ? ` · ${rule.timezone}` : '';
  switch (rule.kind) {
    case 'at':
      return at('automation.helpers.summary.at', {
        time: formatAutomationTimestamp(rule.atUnixMs, rule.timezone || undefined),
        tz,
      });
    case 'every':
      return `${formatEverySeconds(rule.everySeconds)}${tz}`;
    case 'cron':
      return at('automation.helpers.summary.cron', {
        expr: rule.cronExpr || at('automation.helpers.summary.cronEmpty'),
        tz,
      });
  }
}

/** 生成单条自动化计划的触发方式摘要。 */
export function summarizeScheduleTrigger(schedule: AutomationScheduleDto): string {
  switch (schedule.triggerKind) {
    case 'time':
      return summarizeTimeRule(schedule.timeRule);
    case 'manual':
      return at('automation.helpers.summary.manual');
    case 'git': {
      const branch = schedule.gitTrigger?.branch || at('automation.helpers.summary.defaultBranch');
      return at('automation.helpers.summary.git', { branch });
    }
    case 'webhook': {
      const hint = schedule.webhookTrigger?.secretHint;
      return hint
        ? at('automation.helpers.summary.webhookWithHint', { hint })
        : at('automation.helpers.summary.webhook');
    }
  }
}

/** 将 `datetime-local` 表单值转换为 Unix 毫秒时间戳。 */
export function parseLocalDateTimeInput(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** 将 Unix 毫秒时间戳格式化为 `<input type="datetime-local">` 所需的本地时间值。 */
export function formatLocalDateTimeInput(unixMs: number): string {
  const target = unixMs > 0 ? new Date(unixMs) : new Date(Date.now() + 10 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}`;
}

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

// ==============================
// 触发类型与状态展示映射
// ==============================

export const TRIGGER_KIND_LABEL: Readonly<Record<AutomationTriggerKindDto, string>> = {
  time: '定时执行',
  manual: '手动触发',
  git: '分支更新',
  webhook: '外部回调',
};

export const TRIGGER_KIND_SHORT_LABEL: Readonly<Record<AutomationTriggerKindDto, string>> = {
  time: '定时',
  manual: '手动',
  git: '分支',
  webhook: '回调',
};

export type AutomationRunStatusTone = 'primary' | 'amber' | 'destructive' | 'muted' | 'lapis';

export interface RunStatusPresentation {
  readonly label: string;
  readonly tone: AutomationRunStatusTone;
  readonly active: boolean;
}

/** 将自动化运行状态映射为中文文案与语义色调。 */
export function getRunStatusPresentation(state: AutomationRunStateDto | string): RunStatusPresentation {
  switch (state) {
    case 'claimed':
    case 'dispatching':
    case 'running':
      return { label: '运行中', tone: 'primary', active: true };
    case 'retry_wait':
      return { label: '等待重试', tone: 'amber', active: true };
    case 'succeeded':
      return { label: '成功', tone: 'lapis', active: false };
    case 'failed':
      return { label: '失败', tone: 'destructive', active: false };
    case 'skipped':
      return { label: '已跳过', tone: 'muted', active: false };
    case 'missed':
      return { label: '已错过', tone: 'amber', active: false };
    case 'cancelled':
      return { label: '已取消', tone: 'muted', active: false };
    default:
      return { label: '待确认', tone: 'amber', active: false };
  }
}

/** 常用 IANA 时区候选列表（结合当前设备本地时区自动补全）。 */
export const COMMON_TIMEZONES: readonly { readonly value: string; readonly label: string }[] = [
  { value: 'Asia/Shanghai', label: '北京 / 上海 (Asia/Shanghai)' },
  { value: 'Asia/Tokyo', label: '东京 (Asia/Tokyo)' },
  { value: 'Asia/Singapore', label: '新加坡 (Asia/Singapore)' },
  { value: 'Asia/Hong_Kong', label: '香港 (Asia/Hong_Kong)' },
  { value: 'UTC', label: '协调世界时 (UTC)' },
  { value: 'America/Los_Angeles', label: '洛杉矶 (America/Los_Angeles)' },
  { value: 'America/New_York', label: '纽约 (America/New_York)' },
  { value: 'Europe/London', label: '伦敦 (Europe/London)' },
  { value: 'Europe/Berlin', label: '柏林 (Europe/Berlin)' },
];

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
  if (!Number.isFinite(unixMs) || unixMs <= 0) return '暂无';
  try {
    const formatter = new Intl.DateTimeFormat('zh-CN', {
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
    return new Date(unixMs).toLocaleString('zh-CN', { hour12: false });
  }
}

/** 将毫秒耗时格式化为人类可读文本。 */
export function formatAutomationDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return '< 1 秒';
  if (durationMs < 1000) return `${Math.round(durationMs)} 毫秒`;
  const totalSeconds = Math.round(durationMs / 1000);
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) {
    return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分钟`;
  }
  const hours = Math.floor(minutes / 60);
  const remMin = minutes % 60;
  return remMin > 0 ? `${hours} 小时 ${remMin} 分` : `${hours} 小时`;
}

/** 将间隔秒数转为自然中文描述。 */
export function formatEverySeconds(everySeconds: number): string {
  if (!Number.isFinite(everySeconds) || everySeconds <= 0) return '未设置间隔';
  if (everySeconds % 86400 === 0) return `每 ${everySeconds / 86400} 天`;
  if (everySeconds % 3600 === 0) return `每 ${everySeconds / 3600} 小时`;
  if (everySeconds % 60 === 0) return `每 ${everySeconds / 60} 分钟`;
  return `每 ${everySeconds} 秒`;
}

/** 生成定时规则的一行中文摘要。 */
export function summarizeTimeRule(rule?: AutomationTimeRuleDto): string {
  if (!rule) return '未配置定时规则';
  const tz = rule.timezone ? ` · ${rule.timezone}` : '';
  switch (rule.kind) {
    case 'at':
      return `单次执行 · ${formatAutomationTimestamp(rule.atUnixMs, rule.timezone || undefined)}${tz}`;
    case 'every':
      return `${formatEverySeconds(rule.everySeconds)}${tz}`;
    case 'cron':
      return `规则「${rule.cronExpr || '未填写'}」${tz}`;
  }
}

/** 生成单条自动化计划的触发方式摘要。 */
export function summarizeScheduleTrigger(schedule: AutomationScheduleDto): string {
  switch (schedule.triggerKind) {
    case 'time':
      return summarizeTimeRule(schedule.timeRule);
    case 'manual':
      return '仅支持手动立即运行';
    case 'git': {
      const branch = schedule.gitTrigger?.branch || '默认分支';
      return `代码分支「${branch}」更新时触发`;
    }
    case 'webhook': {
      const hint = schedule.webhookTrigger?.secretHint;
      return hint ? `外部回调（密钥尾号 ${hint}）` : '外部回调触发';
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

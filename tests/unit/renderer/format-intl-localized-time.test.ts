// @vitest-environment node
/**
 * 开放插件 SDUI / GitHub 时间戳本地时区与多语言对齐回归单测。
 */

import { describe, expect, it } from 'vitest';
import {
  formatLocalizedDateString,
  formatLocalizedDateTimeString,
  formatLocalizedLogTimeString,
} from '@/lib/formatIntl';

describe('formatIntl · GitHub / SDUI 本地时区与多语言时间对齐', () => {
  it('将 UTC RFC3339 精确换算到本地时区并随 zh-CN / en-US 切换格式', () => {
    const iso = '2026-12-31T07:44:00Z';
    const expectedDate = new Date(Date.parse(iso));
    const expectedZh = new Intl.DateTimeFormat('zh-CN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(expectedDate);
    const expectedEn = new Intl.DateTimeFormat('en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(expectedDate);

    expect(formatLocalizedDateTimeString(iso, 'zh-CN')).toBe(expectedZh);
    expect(formatLocalizedDateTimeString(iso, 'en-US')).toBe(expectedEn);
    expect(formatLocalizedDateTimeString(iso, 'zh-CN')).not.toBe(
      formatLocalizedDateTimeString(iso, 'en-US'),
    );
  });

  it('纯日期 YYYY-MM-DD 保持本地日历日不偏移并按语言对齐', () => {
    const expectedZh = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' }).format(
      new Date(2026, 11, 28),
    );
    const expectedEn = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }).format(
      new Date(2026, 11, 28),
    );
    expect(formatLocalizedDateString('2026-12-28', 'zh-CN')).toBe(expectedZh);
    expect(formatLocalizedDateString('2026-12-28', 'en-US')).toBe(expectedEn);
    expect(formatLocalizedDateTimeString('2026-12-28', 'zh-CN')).toBe(expectedZh);
  });

  it('GitHub Actions 7 位纳秒 UTC 日志时间戳正确转换为本地时区并随语言格式化', () => {
    const nanoIso = '2026-04-19T10:00:02.1234567Z';
    const expectedDate = new Date(Date.parse('2026-04-19T10:00:02.123Z'));
    const expectedZh = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium' }).format(
      expectedDate,
    );
    const expectedEn = new Intl.DateTimeFormat('en-US', { timeStyle: 'medium' }).format(
      expectedDate,
    );
    expect(formatLocalizedLogTimeString(nanoIso, 'zh-CN', '10:00:02')).toBe(expectedZh);
    expect(formatLocalizedLogTimeString(nanoIso, 'en-US', '10:00:02')).toBe(expectedEn);
    expect(formatLocalizedLogTimeString(undefined, 'zh-CN', '10:00:02')).toBe('10:00:02');
  });

  it('兼容旧版无时区时间与非日期文本兜底', () => {
    expect(formatLocalizedDateTimeString('2026-12-29 10:00', 'zh-CN')).toContain('10:00');
    expect(formatLocalizedDateTimeString('刚刚', 'zh-CN')).toBe('刚刚');
    expect(formatLocalizedDateString('', 'en-US')).toBe('');
  });
});

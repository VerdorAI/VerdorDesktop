/**
 * `[Shared]` 诊断日志时间窗过滤、行边界尾裁剪与归档命名工具（零 Node/Electron/DOM 依赖）。
 */

import type { DiagnosticTimeRange } from '../contracts/apis/diagnostics';

// ==============================
// 导出常量、时间窗换算与日志过滤函数
// ==============================

/** 日志因字节预算发生尾部裁剪时置于首行的提示标记。 */
export const DIAGNOSTIC_LOG_TRUNCATED_BANNER =
  '[... older log entries omitted to stay within diagnostic export size budget ...]\n';

/**
 * 将用户选择的时间范围枚举转换为起始毫秒时间戳（`'all'` 返回 `0` 表示不过滤）。
 */
export function resolveSinceUnixMs(
  timeRange: DiagnosticTimeRange,
  nowMs: number = Date.now(),
): number {
  switch (timeRange) {
    case '1h':
      return Math.max(0, nowMs - 60 * 60 * 1000);
    case '24h':
      return Math.max(0, nowMs - 24 * 60 * 60 * 1000);
    case 'all':
    default:
      return 0;
  }
}

/**
 * 生成默认导出压缩包文件名（如 `verdor-logs-20261221-214800.zip`）。
 */
export function buildDiagnosticArchiveFileName(date: Date = new Date()): string {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const mo = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  const h = pad2(date.getHours());
  const mi = pad2(date.getMinutes());
  const s = pad2(date.getSeconds());
  return `verdor-logs-${y}${mo}${d}-${h}${mi}${s}.zip`;
}

/**
 * 尝试解析单行日志行首时间戳（兼容 `[ISO8601]` 与 Go `slog` `time=RFC3339`），解析失败返回 `null`。
 */
export function parseDiagnosticLogLineTimestampMs(line: string): number | null {
  const trimmed = line.trimStart();
  if (!trimmed) {
    return null;
  }
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx > 1) {
      const parsed = Date.parse(trimmed.slice(1, closeIdx));
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  if (trimmed.startsWith('time=')) {
    const rest = trimmed.slice('time='.length);
    let token = rest;
    if (rest.startsWith('"')) {
      const endQuote = rest.indexOf('"', 1);
      if (endQuote > 1) {
        token = rest.slice(1, endQuote);
      }
    } else {
      const spaceIdx = rest.search(/\s/);
      if (spaceIdx > 0) {
        token = rest.slice(0, spaceIdx);
      }
    }
    const parsed = Date.parse(token);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

/**
 * 按起始时间戳筛选日志文本；紧随带时间戳行之后的无时间戳续行（如堆栈）继承上一条时间戳。
 */
export function filterDiagnosticLogLinesSince(content: string, sinceUnixMs: number): string {
  if (!content || sinceUnixMs <= 0) {
    return content;
  }
  const lines = content.split(/\r?\n/);
  const kept: string[] = [];
  let hasTimestamped = false;
  let lastKnownMs = 0;

  for (const line of lines) {
    const ts = parseDiagnosticLogLineTimestampMs(line);
    if (ts !== null) {
      hasTimestamped = true;
      lastKnownMs = ts;
      if (ts >= sinceUnixMs) {
        kept.push(line);
      }
      continue;
    }
    if (hasTimestamped) {
      if (lastKnownMs >= sinceUnixMs) {
        kept.push(line);
      }
    } else {
      kept.push(line);
    }
  }

  const joined = kept.join('\n').replace(/\n+$/, '');
  return joined ? `${joined}\n` : '';
}

/**
 * 将 UTF-8 文本按最大字节数从尾部对齐行边界截断，优先保留最新日志行。
 */
export function tailTruncateUtf8OnLineBoundary(
  content: string,
  maxBytes: number,
): { readonly text: string; readonly truncated: boolean; readonly originalBytes: number } {
  const encoder = new TextEncoder();
  const encoded = encoder.encode(content);
  const originalBytes = encoded.byteLength;
  if (maxBytes <= 0) {
    return { text: '', truncated: originalBytes > 0, originalBytes };
  }
  if (originalBytes <= maxBytes) {
    return { text: content, truncated: false, originalBytes };
  }

  let slice = encoded.subarray(originalBytes - maxBytes);
  // 跳过可能被截断的 UTF-8 续字节（10xxxxxx）。
  let start = 0;
  while (start < slice.length && (slice[start]! & 0xc0) === 0x80) {
    start += 1;
  }
  slice = slice.subarray(start);

  const decoder = new TextDecoder('utf-8', { fatal: false });
  let text = decoder.decode(slice);
  const firstNewline = text.indexOf('\n');
  if (firstNewline >= 0 && firstNewline + 1 < text.length) {
    text = text.slice(firstNewline + 1);
  }
  return { text, truncated: true, originalBytes };
}

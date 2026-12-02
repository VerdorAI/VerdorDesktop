/**
 * Pure formatting utilities for timestamps, token counts, byte sizes,
 * file paths, and project names. Zero DOM or React dependencies.
 */

export function formatRelativeTime(unixMs: number, nowMs: number = Date.now()): string {
  if (!Number.isFinite(unixMs) || unixMs <= 0) return '刚刚';
  const diffSec = Math.floor((nowMs - unixMs) / 1000);
  if (diffSec < 10) return '刚刚';
  if (diffSec < 60) return `${diffSec} 秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} 天前`;

  const date = new Date(unixMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatClockTime(unixMs: number): string {
  if (!Number.isFinite(unixMs) || unixMs <= 0) return '--:--';
  const date = new Date(unixMs);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function formatDurationMs(durationMs: number | undefined): string {
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 0) {
    return '';
  }
  if (durationMs < 1000) return `${Math.round(durationMs)}ms`;
  const sec = durationMs / 1000;
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)}s`;
  const minutes = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  return `${minutes}m ${remSec}s`;
}

export function formatTokenCount(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0';
  if (tokens < 1_000) return String(Math.round(tokens));
  if (tokens < 1_000_000) {
    const k = tokens / 1_000;
    return `${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, '')}K`;
  }
  const m = tokens / 1_000_000;
  return `${m >= 100 ? Math.round(m) : m.toFixed(2).replace(/\.?0+$/, '')}M`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const;
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const formatted = idx === 0 ? String(Math.round(value)) : value.toFixed(value >= 100 ? 0 : 1);
  return `${formatted.replace(/\.0$/, '')} ${units[idx]}`;
}

export function formatCostUsd(costUsd: number): string {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return '$0.00';
  if (costUsd < 0.01) return `$${costUsd.toFixed(4)}`;
  return `$${costUsd.toFixed(2)}`;
}

export function extractProjectName(workspaceRoot: string): string {
  const normalized = (workspaceRoot || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normalized) return '未命名项目';
  const segments = normalized.split('/').filter(Boolean);
  return segments[segments.length - 1] || normalized;
}

export function truncatePath(rawPath: string, maxLength = 48): string {
  const normalized = (rawPath || '').trim().replace(/\\/g, '/');
  if (normalized.length <= maxLength) return normalized;
  if (maxLength <= 8) return `…${normalized.slice(-(maxLength - 1))}`;

  const segments = normalized.split('/').filter(Boolean);
  if (segments.length <= 2) {
    const keep = maxLength - 1;
    return `…${normalized.slice(-keep)}`;
  }

  const tail = segments.slice(-2).join('/');
  if (tail.length + 2 <= maxLength) {
    return `…/${tail}`;
  }
  return `…${normalized.slice(-(maxLength - 1))}`;
}

/**
 * `[Renderer]` 面向 UI 展示的纯文本格式化工具集合。
 *
 * @remarks
 * 提供相对时间、时钟时间、耗时、Token 数量、字节大小、美元费用及工作区路径的
 * 无副作用纯函数格式化能力，零 DOM 与 React 依赖，可安全用于测试与 Store 选择器。
 */

// ==============================
// 时间与耗时格式化
// ==============================

/**
 * 将 Unix 毫秒时间戳格式化为中文相对时间文本。
 *
 * @remarks
 * 边界处理规则：
 * - 非有限数或 `<= 0` 的时间戳回退为 `'刚刚'`；
 * - 距 `nowMs` 小于 `10` 秒（含未来时间差）返回 `'刚刚'`；
 * - `30` 天以内按秒 / 分钟 / 小时 / 天递增显示，超过 `30` 天回退为 `YYYY-MM-DD` 本地日期。
 *
 * @param unixMs - 目标事件的 Unix 毫秒时间戳
 * @param nowMs - 参考当前时间的 Unix 毫秒时间戳
 * @defaultValue `nowMs` 默认取 `Date.now()`
 * @returns 面向界面展示的中文相对时间或日期字符串
 *
 * @example
 * ```ts
 * formatRelativeTime(1_700_000_000_000, 1_700_000_045_000); // '45 秒前'
 * formatRelativeTime(0); // '刚刚'
 * ```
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

/**
 * 将 Unix 毫秒时间戳格式化为 24 小时制 `HH:MM:SS` 时钟文本。
 *
 * @param unixMs - 目标 Unix 毫秒时间戳
 * @returns 零填充的 `HH:MM:SS` 字符串；当输入非有限数或 `<= 0` 时返回 `'--:--'`
 *
 * @example
 * ```ts
 * formatClockTime(0); // '--:--'
 * ```
 */
export function formatClockTime(unixMs: number): string {
  if (!Number.isFinite(unixMs) || unixMs <= 0) return '--:--';
  const date = new Date(unixMs);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/**
 * 将毫秒耗时格式化为紧凑的可读短文本。
 *
 * @remarks
 * - `undefined`、非有限数或负数返回空字符串 `''`；
 * - 小于 `1000ms` 四舍五入为整毫秒（如 `'450ms'`）；
 * - `1s`～`60s` 之间小于 `10s` 保留 1 位小数，`>= 10s` 取整数秒；
 * - `>= 60s` 格式化为 `'Xm Ys'`。
 *
 * @param durationMs - 持续时长（毫秒）
 * @returns 紧凑耗时字符串；输入无效时返回 `''`
 *
 * @example
 * ```ts
 * formatDurationMs(450);   // '450ms'
 * formatDurationMs(3500);  // '3.5s'
 * formatDurationMs(95000); // '1m 35s'
 * ```
 */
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

// ==============================
// 数值、容量与费用格式化
// ==============================

/**
 * 将模型 Token 计数格式化为带 `K` / `M` 量级后缀的紧凑字符串。
 *
 * @param tokens - Token 总数量；非有限数或 `<= 0` 返回 `'0'`
 * @returns 紧凑计数字符串，如 `'850'`、`'12.5K'` 或 `'1.25M'`
 *
 * @example
 * ```ts
 * formatTokenCount(12500); // '12.5K'
 * formatTokenCount(0);     // '0'
 * ```
 */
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

/**
 * 按 1024 二进制进制将字节数格式化为可读容量文本。
 *
 * @param bytes - 字节长度；非有限数或 `<= 0` 返回 `'0 B'`
 * @returns 带 `B` / `KB` / `MB` / `GB` / `TB` 单位的容量字符串
 *
 * @example
 * ```ts
 * formatBytes(1536); // '1.5 KB'
 * ```
 */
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

/**
 * 将美元费用数值格式化为固定精度的 `$` 金额文本。
 *
 * @remarks
 * 当费用大于 `0` 且小于 `$0.01` 时保留 4 位小数以展示微额 Token 消耗，其余正值保留 2 位小数。
 *
 * @param costUsd - 美元费用；非有限数或 `<= 0` 返回 `'$0.00'`
 * @returns 格式化后的美元金额字符串
 *
 * @example
 * ```ts
 * formatCostUsd(0.0042); // '$0.0042'
 * formatCostUsd(1.5);    // '$1.50'
 * ```
 */
export function formatCostUsd(costUsd: number): string {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return '$0.00';
  if (costUsd < 0.01) return `$${costUsd.toFixed(4)}`;
  return `$${costUsd.toFixed(2)}`;
}

// ==============================
// 工作区路径与项目名称提取
// ==============================

/**
 * 从工作区绝对路径中提取末级目录名作为项目展示名称。
 *
 * @remarks
 * 自动将 Windows 反斜杠 `\` 规范化为 `/` 并剥离末尾多余斜杠；
 * 当传入空串或纯空白时回退为 `'未命名项目'`。
 *
 * @param workspaceRoot - 工作区根目录路径
 * @returns 提取的项目名称；路径为空时返回 `'未命名项目'`
 *
 * @example
 * ```ts
 * extractProjectName('/Users/dev/VerdorDesktop/'); // 'VerdorDesktop'
 * extractProjectName('');                          // '未命名项目'
 * ```
 */
export function extractProjectName(workspaceRoot: string): string {
  const normalized = (workspaceRoot || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normalized) return '未命名项目';
  const segments = normalized.split('/').filter(Boolean);
  return segments[segments.length - 1] || normalized;
}

/**
 * 在保留末尾路径语义的前提下截断过长的文件或目录路径。
 *
 * @remarks
 * 当路径段数大于 2 且末两级路径长度满足预算时，优先保留 `…/<parent>/<file>` 结构，
 * 否则从左侧按字符预算保留末尾片段并添加 `…` 前缀。
 *
 * @param rawPath - 待截断的原始文件或目录路径
 * @param maxLength - 最大允许输出字符数
 * @defaultValue `maxLength` 默认为 `48`
 * @returns 规范化并按需左截断后的路径字符串
 *
 * @example
 * ```ts
 * truncatePath('src/renderer/entities/timeline/reducer.ts', 24);
 * // => '…/timeline/reducer.ts'
 * ```
 */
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

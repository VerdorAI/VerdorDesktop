/**
 * `[Renderer]` VerdorHub 客户端配对与设备列表展示辅助函数模块。
 */

// ==============================
// 导出时间、错误与剪贴板辅助函数
// ==============================

/**
 * 将 Unix 毫秒时间戳格式化为面向中文用户的自然相对时间或精确日期时间。
 *
 * @param unixMs - Unix 毫秒时间戳（`0` 或负数表示暂无记录）
 * @param emptyLabel - 无记录时的占位文案，默认 `'从未'`
 * @returns 格式化后的中文时间描述
 */
export function formatHubTimestamp(unixMs: number, emptyLabel = '从未'): string {
  if (!Number.isFinite(unixMs) || unixMs <= 0) {
    return emptyLabel;
  }
  const diffMs = Date.now() - unixMs;
  if (diffMs >= 0 && diffMs < 60_000) {
    return '刚刚';
  }
  if (diffMs >= 60_000 && diffMs < 3_600_000) {
    return `${Math.floor(diffMs / 60_000)} 分钟前`;
  }
  if (diffMs >= 3_600_000 && diffMs < 86_400_000) {
    return `${Math.floor(diffMs / 3_600_000)} 小时前`;
  }
  const date = new Date(unixMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  return `${year}/${month}/${day} ${hour}:${minute}`;
}

/**
 * 将未知错误对象提取为简洁自然的中文错误提示（不包含工程前缀或敏感凭据）。
 *
 * @param err - 捕获到的异常对象或错误文本
 * @param fallback - 异常缺少可读信息时的兜底提示
 * @returns 适合直接展示给用户的错误说明
 */
export function formatHubErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const cleaned = raw.replace(/^\[[a-z0-9_]+\]\s*/i, '').trim();
  if (!cleaned) {
    return fallback;
  }
  if (/failed to fetch|networkerror|load failed|econnrefused/i.test(cleaned)) {
    return '无法连接到中继服务，请检查服务地址和网络连接后重试。';
  }
  if (/permission_denied|unauthenticated/i.test(cleaned)) {
    return '当前配对授权已失效或已被吊销，请前往 Hub 管理网页重新生成配对链接。';
  }
  return cleaned;
}

/**
 * 将文本复制到系统剪贴板，返回是否复制成功。
 *
 * @param text - 待复制的文本内容
 * @returns 复制成功返回 `true`，环境不可用或被拒绝时返回 `false`
 */
export async function copyHubText(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

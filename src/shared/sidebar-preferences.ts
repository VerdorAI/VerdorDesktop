/**
 * `[Shared]` 侧边栏分组默认显示对话条数上限的共享常量与归一化工具。
 *
 * @remarks
 * 供桌面主进程 `DesktopStore`、纯 Web SPA 存储层与渲染层 `useUiStore` 共用同一套边界约束：
 * - `0`（{@link SIDEBAR_GROUP_LIMIT_UNLIMITED}）表示不限条数，默认展开分组内全部对话；
 * - `[3, 20]` 区间内的整数表示每个分组默认先展示的条数，点击「载入更多」时按同一数值分批递增。
 */

// ==============================
// 导出公共边界常量与归一化函数
// ==============================

/** 侧边栏分组默认展示对话条数（默认先展示 5 条，其余点击分批载入）。 */
export const SIDEBAR_GROUP_LIMIT_DEFAULT = 5;

/** 侧边栏分组限条模式的最小值。 */
export const SIDEBAR_GROUP_LIMIT_MIN = 3;

/** 侧边栏分组限条模式的最大值。 */
export const SIDEBAR_GROUP_LIMIT_MAX = 20;

/** 侧边栏分组「不限 / 全部显示」的约定哨兵值。 */
export const SIDEBAR_GROUP_LIMIT_UNLIMITED = 0;

/** 侧边栏自定义项目/工作区分组顺序的最大持久化条目数上限。 */
export const SIDEBAR_WORKSPACE_ORDER_MAX = 200;

/**
 * 归一化侧边栏分组默认显示条数偏好：
 * - `0` 原样保留（表示不限条数）；
 * - 其余有限数字四舍五入并限幅至 `[3, 20]`；
 * - 缺失、非数字或负数回退至默认值 `5`。
 */
export function normalizeSidebarGroupLimit(value: unknown): number {
  if (value === SIDEBAR_GROUP_LIMIT_UNLIMITED) {
    return SIDEBAR_GROUP_LIMIT_UNLIMITED;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value < 0) return SIDEBAR_GROUP_LIMIT_DEFAULT;
    return Math.max(SIDEBAR_GROUP_LIMIT_MIN, Math.min(SIDEBAR_GROUP_LIMIT_MAX, Math.round(value)));
  }
  return SIDEBAR_GROUP_LIMIT_DEFAULT;
}

/**
 * 归一化侧边栏「分组」视图下的自定义工作区/项目分组顺序列表：
 * - 过滤非字符串与空白条目；
 * - 保留首次出现位置去重，并限幅至 {@link SIDEBAR_WORKSPACE_ORDER_MAX}。
 */
export function normalizeSidebarWorkspaceOrder(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
    if (normalized.length >= SIDEBAR_WORKSPACE_ORDER_MAX) break;
  }
  return normalized;
}

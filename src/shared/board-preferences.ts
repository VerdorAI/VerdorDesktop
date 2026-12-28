/**
 * `[Shared]` 实况看板卡片顺序与状态条数上限偏好约束（`design/0011`）。
 *
 * @remarks
 * 供桌面主进程 `DesktopStore` 与纯 Web SPA 水合层复用同一套边界与归一化规则。
 */

/** 实况看板参与用户自定义排序的 4 类卡片 ID 默认顺序。 */
export const BOARD_CARD_ORDER = ['agents', 'terminals', 'status', 'deliverables'] as const;

/** 实况看板可排序卡片 ID 联合类型。 */
export type BoardCardId = (typeof BOARD_CARD_ORDER)[number];

/** 实况看板「状态」卡片展示条数允许的最小值。 */
export const BOARD_STATUS_MIN = 3;

/** 实况看板「状态」卡片展示条数允许的最大值。 */
export const BOARD_STATUS_MAX = 15;

/** 项目卡不参与排序；丢弃未知、重复项，将缺失项按默认顺序补齐。 */
export function normalizeBoardOrder(value: unknown): BoardCardId[] {
  const result = new Set<BoardCardId>();
  if (Array.isArray(value)) {
    for (const key of value) {
      if (BOARD_CARD_ORDER.includes(key)) result.add(key);
    }
  }
  for (const key of BOARD_CARD_ORDER) result.add(key);
  return [...result];
}

/** 仅限制活动状态条数，不截断在线智能体。 */
export function normalizeBoardLimit(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(BOARD_STATUS_MIN, Math.min(BOARD_STATUS_MAX, Math.round(value)))
    : BOARD_STATUS_MIN;
}

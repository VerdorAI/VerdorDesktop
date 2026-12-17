/** `[Shared]` 实况看板偏好（design/0011）。桌面存储与 Web 水合复用同一套边界。 */
export const BOARD_CARD_ORDER = ['agents', 'terminals', 'status', 'deliverables'] as const;
export type BoardCardId = (typeof BOARD_CARD_ORDER)[number];
export const BOARD_STATUS_MIN = 3;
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

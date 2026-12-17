import { describe, expect, it } from 'vitest';
import { BOARD_CARD_ORDER, normalizeBoardLimit, normalizeBoardOrder } from '@shared/board-preferences';
import { moveVisibleCard } from '@/features/right-side/board/useBoardSort';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';
import type { DesktopPreferences } from '@shared/types/preferences';

describe('实况看板顺序与显示上限', () => {
  it('只对可见分组排序，忽略越界目标，隐藏分组保留原位', () => {
    const visible = ['agents', 'status', 'deliverables'] as const;
    expect(moveVisibleCard(BOARD_CARD_ORDER, visible, 'deliverables', 0)).toEqual([
      'deliverables', 'terminals', 'agents', 'status',
    ]);
    expect(moveVisibleCard(BOARD_CARD_ORDER, visible, 'agents', -1)).toBe(BOARD_CARD_ORDER);
    expect(moveVisibleCard(BOARD_CARD_ORDER, visible, 'status', 3)).toBe(BOARD_CARD_ORDER);
    expect(moveVisibleCard(BOARD_CARD_ORDER, visible, 'terminals', 1)).toBe(BOARD_CARD_ORDER);
  });

  it('存储入口与客户端一致去重、补齐，工作区不可加入排序', () => {
    const input = ['status', 'project', 'agents', 'status', null];
    const order = ['status', 'agents', 'terminals', 'deliverables'];
    expect(normalizeBoardOrder(input)).toEqual(order);
    expect(normalizeBoardOrder(null)).toEqual(BOARD_CARD_ORDER);
    const prefs = sanitizePreferences({ boardCardOrder: ['status', 'agents', 'status'], boardStatusLimit: 22 }, {} as DesktopPreferences);
    expect(prefs.boardCardOrder).toEqual(order);
    expect(prefs.boardStatusLimit).toBe(15);
  });

  it.each([[Number.NaN, 3], [1, 3], [4.7, 5], [14, 14], [16, 15]])('将上限 %s 归一到 %s', (raw, expected) => {
    expect(normalizeBoardLimit(raw)).toBe(expected);
  });
});

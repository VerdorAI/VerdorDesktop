/**
 * `[Renderer]` 右侧栏实况看板所在活跃分栏索引推导纯辅助模块（`design/0011`）。
 */

import type { UiStoreState } from './types';

/** 收起 RSide 不改变活动标签；再次打开时保留原分栏。 */
export function activeBoardPane({ panes, rightSplit }: Pick<UiStoreState, 'panes' | 'rightSplit'>) {
  if (rightSplit && panes[1].activeTab === 'board' && !panes[1].activePluginTabId) return 1;
  if (panes[0].activeTab === 'board' && !panes[0].activePluginTabId) return 0;
  return null;
}

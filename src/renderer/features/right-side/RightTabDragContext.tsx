import * as React from 'react';
import type { RightSideTabId } from '@/stores/ui.store';
import type { RightTabDropTarget } from './rightSideHelpers';

// ==============================
// 内部拖拽状态与上下文契约
// ==============================

/**
 * 当前正在进行的右侧栏页签拖拽快照。
 *
 * @internal
 */
export interface ActiveRightTabDrag {
  readonly fromPaneIdx: 0 | 1;
  readonly tabId: RightSideTabId;
  readonly clientX: number;
  readonly clientY: number;
}

/**
 * {@link RightTabDragContext} 提供的页签拖拽上下文接口。
 *
 * @internal
 */
export interface RightTabDragContextValue {
  readonly activeDrag: ActiveRightTabDrag | null;
  readonly dropTarget: RightTabDropTarget | null;
  readonly startTabPointerDown: (
    event: React.PointerEvent<HTMLElement>,
    paneIdx: 0 | 1,
    tabId: RightSideTabId,
  ) => void;
}

const DEFAULT_CONTEXT: RightTabDragContextValue = {
  activeDrag: null,
  dropTarget: null,
  startTabPointerDown: () => {},
};

/**
 * `[Renderer]` 协调 `RightSideStack` 与 `RightSideCardHeader` 之间页签拖拽分栏与跨栏迁移的上下文。
 *
 * @internal
 */
export const RightTabDragContext = React.createContext<RightTabDragContextValue>(DEFAULT_CONTEXT);

/**
 * 读取右侧页签拖拽上下文。
 *
 * @internal
 */
export function useRightTabDragContext(): RightTabDragContextValue {
  return React.useContext(RightTabDragContext);
}

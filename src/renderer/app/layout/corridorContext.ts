/**
 * `[Renderer]` 工作台安全走廊与悬浮看板列占位共享上下文。
 */

import * as React from 'react';

/**
 * {@link WorkbenchCorridorContext} 传递的实时工作台布局走廊几何信息。
 */
export interface WorkbenchCorridorValue {
  /** `Left Side` 主画布当前可用宽度（像素）。 */
  readonly chatAvailWidth: number;
  /** 当前路由是否允许展示右侧面板与悬浮实况看板。 */
  readonly rightSideRouteVisible: boolean;
  /** 悬浮看板在独立占列模式（`column`）下需在聊天内容与输入区右侧让出的占位宽度（含右缘留白，像素）。 */
  readonly floatingBoardColumnReservePx: number;
  /**
   * 当前是否正处于从非对话路由切回对话页的 `'route-enter'` 首帧/门禁期（含首帧纯派生 commit 前窗口，BUG 0207 · P1-1）。
   *
   * @defaultValue false
   */
  readonly isRouteEnterHold?: boolean;
}

const DEFAULT_CORRIDOR_VALUE: WorkbenchCorridorValue = {
  chatAvailWidth: 0,
  rightSideRouteVisible: false,
  floatingBoardColumnReservePx: 0,
  isRouteEnterHold: false,
};

/**
 * `[Renderer]` 将 {@link WorkbenchShell} 计算的走廊与悬浮看板占位信息透传给会话主舞台。
 */
export const WorkbenchCorridorContext =
  React.createContext<WorkbenchCorridorValue>(DEFAULT_CORRIDOR_VALUE);

/**
 * `[Renderer]` 读取当前工作台走廊与悬浮看板占位上下文；独立单测挂载时安全回退为零占位默认值。
 */
export function useWorkbenchCorridor(): WorkbenchCorridorValue {
  return React.useContext(WorkbenchCorridorContext);
}
